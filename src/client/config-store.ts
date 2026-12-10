/**
 * The one client config store shared by the settings page and every entry
 * point (R01.16, R01.17). It owns the live `ConfigView`, the revision it was
 * read at, and the in-flight load/save state; components subscribe through
 * `useSyncExternalStore`, so saving a display mode updates the header entry in
 * the same render pass and external edits arrive on reload without a remount.
 *
 * The module keeps no timers and no DOM state; `resetConfigStore` returns it
 * to `idle` when the plugin unloads (R01.25).
 */
import type { ConfigView, Entries } from '../shared/config'
import {
  ApiError,
  deleteOpener as deleteOpenerRequest,
  fetchConfig,
  type OpenerInput,
  postOpener,
  putEnabled,
  putEntries,
  putOpener,
  putOrder,
} from './api'

/** Lifecycle of the shared config view. */
export type ConfigStatus = 'idle' | 'loading' | 'ready' | 'error'

/** One shape problem a config read reported, ready to show under the path. */
export interface ConfigIssue {
  /** Dotted location inside the document, such as `openers.0.exe`; empty when the issue is the whole file. */
  readonly path: string
  /** Technical validator message; the UI keeps it verbatim for the reader. */
  readonly message: string
}

/** A Host failure translated into the facts the UI needs. */
export interface ConfigStoreError {
  /** Host error code such as `config-invalid` or `revision-conflict`. */
  readonly code: string
  /** Raw Host message, kept for diagnostics; the UI shows localized copy. */
  readonly message: string
  /** Config path reported by a config read failure, when the Host sent one. */
  readonly configPath?: string
  /** Shape problems a config read reported, when the Host sent them. */
  readonly issues?: readonly ConfigIssue[]
}

/** One rejected opener mutation, kept by the caller for inline form errors. */
export interface OpenerMutationFailure {
  /** Host error code such as `invalid-opener` or `revision-conflict`. */
  readonly code: string
  /** Raw Host message, kept for diagnostics. */
  readonly message: string
  /** Structured detail such as `{field, reason}` or `{revision}`. */
  readonly details: unknown
}

/** The outcome of one opener create, edit, or delete. */
export type OpenerMutationResult =
  | {
      readonly ok: true
      /**
       * Set when the Host saved an opener whose launch form ignores its
       * argument template (R03.5). The form shows this instead of closing
       * silently; a delete never carries it.
       */
      readonly argsIgnored?: boolean
    }
  | { readonly ok: false; readonly error: OpenerMutationFailure }

/** The shared snapshot every consumer renders from. */
export interface ConfigStoreState {
  /** Where the store is in its load lifecycle. */
  readonly status: ConfigStatus
  /** The live view; absent before the first successful load and after a failed one. */
  readonly view?: ConfigView
  /** The last read failure, kept until the next load. */
  readonly error?: ConfigStoreError
  /** Whether an entries, order, or enabled write is in flight; entry controls disable while true. */
  readonly saving?: boolean
  /** The last entries write failure, kept until the next save or load. */
  readonly saveError?: ConfigStoreError
  /** The last order/enabled write failure, shown inline in the opener list. */
  readonly writeError?: ConfigStoreError
  /**
   * Set after an order/enabled 409: the store refetched the view and the page
   * shows a conflict notice. Cleared by the next successful write or load.
   */
  readonly conflict?: ConfigStoreError
}

let state: ConfigStoreState = { status: 'idle' }
const listeners = new Set<() => void>()
/** Bumped by reset so a response landing after unload cannot resurrect state. */
let generation = 0
let inFlightLoad: Promise<void> | undefined
let inFlightSave: Promise<void> | undefined
let inFlightMutation: Promise<OpenerMutationResult> | undefined
let inFlightController: AbortController | undefined

/**
 * Replace the snapshot and notify every subscriber.
 * @param next - the next state.
 */
function setState(next: ConfigStoreState): void {
  state = next
  for (const listener of [...listeners]) listener()
}

/**
 * Read the current snapshot; stable between changes for `useSyncExternalStore`.
 * @returns the current state.
 */
export function getConfigState(): ConfigStoreState {
  return state
}

/**
 * Subscribe to snapshot changes.
 * @param listener - called after every state replacement.
 * @returns unsubscribe.
 */
export function subscribeConfigState(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Read the stored config view through `GET /dsh-openers/config` (R01.17).
 * Concurrent calls share one request; a load keeps the previous view visible
 * while it runs, and a failed read drops the view so entries never render from
 * an invalid document (R01.15).
 * @returns settles when the request finished and the state was updated.
 */
export function loadConfig(): Promise<void> {
  if (inFlightLoad !== undefined) return inFlightLoad
  const requestedAt = generation
  const controller = new AbortController()
  inFlightController = controller

  setState({
    ...state,
    status: 'loading',
    error: undefined,
    saveError: undefined,
    writeError: undefined,
    conflict: undefined,
  })
  const clearLoad = (): void => {
    if (inFlightLoad !== task) return
    inFlightLoad = undefined
    if (inFlightController === controller) inFlightController = undefined
  }
  const task = (async () => {
    try {
      const view = await fetchConfig(controller.signal)
      if (requestedAt !== generation) return
      setState({ status: 'ready', view, error: undefined, saving: false })
    } catch (error) {
      if (requestedAt !== generation) return
      setState({ status: 'error', error: storeError(error), saving: false })
    }
  })()
  inFlightLoad = task
  void task.then(clearLoad, clearLoad)
  return task
}

/**
 * Ensure the live view is available to a surface that can open before any
 * subscribing component mounts — the context-menu targets. A ready store
 * resolves without a request, an in-flight load is shared, and an idle or
 * failed store loads again so an external fix reaches the next menu.
 * @returns settles when a load finished, successfully or not.
 */
export function ensureConfigLoaded(): Promise<void> {
  if (state.status === 'ready') return Promise.resolve()
  return loadConfig()
}

/**
 * Store the complete four-entry display-mode object at the loaded revision
 * (R01.16). The returned view is adopted on success; a `revision-conflict`
 * adopts nothing and leaves the conflict for the Entries section's inline
 * notice, which offers a reload (R01.16).
 * @param entries - the complete four-entry object the user chose.
 * @returns settles when the write finished and the state was updated.
 */
export function saveEntries(entries: Entries): Promise<void> {
  if (inFlightSave !== undefined) return inFlightSave
  const view = state.view
  if (view === undefined) return Promise.resolve()
  const requestedAt = generation

  setState({ ...state, saving: true, saveError: undefined, writeError: undefined, conflict: undefined })
  const clearSave = (): void => {
    if (inFlightSave === task) inFlightSave = undefined
  }
  const task = (async () => {
    try {
      const next = await putEntries(view.revision, entries)
      if (requestedAt !== generation) return
      setState({ status: 'ready', view: next, error: undefined, saving: false })
    } catch (error) {
      if (requestedAt !== generation) return
      setState({ ...state, saving: false, saveError: storeError(error) })
    }
  })()
  inFlightSave = task
  void task.then(clearSave, clearSave)
  return task
}

/**
 * Store a complete opener order at the loaded revision (R01.2, R01.16). The
 * Host answers the full new view, which the store adopts so every entry point
 * follows the new array order immediately. A 409 triggers a refetch and keeps
 * a conflict notice: the user's order is never silently dropped or overwritten.
 * @param ids - every current opener id, in the requested order.
 * @returns settles when the write finished and the state was updated.
 */
export function reorder(ids: readonly string[]): Promise<void> {
  return writeConfigView((revision) => putOrder(revision, ids))
}

/**
 * Toggle one opener's enabled flag at the loaded revision (R01.6, R01.16).
 * Disabled openers stay in the view but disappear from every entry point
 * through `usableOpeners`. A 409 refetches and reports a conflict.
 * @param openerId - the opener's stable id.
 * @param enabled - the requested flag.
 * @returns settles when the write finished and the state was updated.
 */
export function setEnabled(openerId: string, enabled: boolean): Promise<void> {
  return writeConfigView((revision) => putEnabled(openerId, revision, enabled))
}

/** A config write whose success answer is the complete new view. */
type ViewWrite = (revision: number) => Promise<ConfigView>

/**
 * Run one order/enabled write at the loaded revision and adopt its full view.
 * A stale revision refetches and keeps a conflict notice for the page; any
 * other failure keeps the current view and records an inline error.
 * @param request - sends the write with the loaded revision.
 * @returns settles when the write and any refetch finished.
 */
function writeConfigView(request: ViewWrite): Promise<void> {
  if (inFlightSave !== undefined) return inFlightSave
  const view = state.view
  if (view === undefined) return Promise.resolve()
  const requestedAt = generation

  setState({ ...state, saving: true, saveError: undefined, writeError: undefined, conflict: undefined })
  const clearSave = (): void => {
    if (inFlightSave === task) inFlightSave = undefined
  }
  const task = (async () => {
    try {
      const next = await request(view.revision)
      if (requestedAt !== generation) return
      setState({ status: 'ready', view: next, error: undefined, saving: false })
    } catch (error) {
      if (requestedAt !== generation) return
      const failure = storeError(error)
      if (failure.code !== 'revision-conflict') {
        setState({ ...state, saving: false, writeError: failure })
        return
      }
      setState({ ...state, saving: false, conflict: failure })
      await refetchAfterConflict(requestedAt, failure)
    }
  })()
  inFlightSave = task
  void task.then(clearSave, clearSave)
  return task
}

/**
 * Refetch the view after a revision conflict so the page reflects what was
 * actually stored. The previous view stays visible if the refetch fails, and
 * the conflict notice is preserved so the user knows why nothing changed.
 * @param requestedAt - the store generation the write started in.
 * @param conflict - the 409 failure to keep in state.
 * @returns settles when the refetch finished.
 */
async function refetchAfterConflict(requestedAt: number, conflict: ConfigStoreError): Promise<void> {
  try {
    const view = await fetchConfig()
    if (requestedAt !== generation) return
    setState({ status: 'ready', view, error: undefined, saving: false, conflict })
  } catch {
    // The conflict notice already explains the failure; the config block can reload.
  }
}

/**
 * Create one opener at the loaded revision (R01.8, R01.16). On success the
 * store refetches, so the list and every entry point see the new opener
 * immediately; a failure is returned for the form to pin beside a field.
 * @param input - the validated form fields.
 * @returns whether the mutation succeeded, or the Host failure.
 */
export function createOpener(input: OpenerInput): Promise<OpenerMutationResult> {
  return mutateOpeners((revision) => postOpener(revision, input))
}

/**
 * Edit one opener at the loaded revision (R01.9, R01.16).
 * @param openerId - the opener's stable id.
 * @param input - the validated form fields.
 * @returns whether the mutation succeeded, or the Host failure.
 */
export function updateOpener(openerId: string, input: OpenerInput): Promise<OpenerMutationResult> {
  return mutateOpeners((revision) => putOpener(openerId, revision, input))
}

/**
 * Delete one opener at the loaded revision (R01.8, R01.16).
 * @param openerId - the opener's stable id.
 * @returns whether the mutation succeeded, or the Host failure.
 */
export function removeOpener(openerId: string): Promise<OpenerMutationResult> {
  return mutateOpeners((revision) => deleteOpenerRequest(openerId, revision))
}

/**
 * Run one opener write and refetch the view afterwards. Only one opener
 * mutation runs at a time; a failed write leaves the current view untouched.
 * @param request - sends the write with the loaded revision.
 * @returns whether the mutation succeeded, or the Host failure.
 */
function mutateOpeners(request: (revision: number) => Promise<unknown>): Promise<OpenerMutationResult> {
  if (inFlightMutation !== undefined) return inFlightMutation
  const view = state.view
  if (view === undefined) {
    return Promise.resolve({
      ok: false,
      error: { code: 'config-unavailable', message: 'the config view is not loaded yet', details: undefined },
    })
  }
  const requestedAt = generation
  setState({ ...state, saving: true, saveError: undefined, writeError: undefined, conflict: undefined })
  const clearMutation = (): void => {
    if (inFlightMutation === task) inFlightMutation = undefined
  }
  const task = (async (): Promise<OpenerMutationResult> => {
    let answer: unknown
    try {
      answer = await request(view.revision)
    } catch (error) {
      if (requestedAt === generation) setState({ ...state, saving: false })
      return { ok: false, error: mutationFailure(error) }
    }
    if (requestedAt !== generation) return { ok: true }
    await refreshAfterMutation()
    // R03.5: the Host marks a saved opener whose launch form drops the argument
    // template. The form must read it before closing, or the warning is lost.
    return argsIgnoredOf(answer) ? { ok: true, argsIgnored: true } : { ok: true }
  })()
  inFlightMutation = task
  void task.then(clearMutation, clearMutation)
  return task
}

/**
 * Refetch the view after a successful write. A load already in flight is
 * awaited first, then a fresh load runs, so the adopted list includes the
 * write instead of the older snapshot that load started from (R01.17).
 * @returns settles when the fresh view was adopted.
 */
async function refreshAfterMutation(): Promise<void> {
  if (inFlightLoad !== undefined) await inFlightLoad
  await loadConfig()
}

/**
 * Read the Host's `argsIgnored` marker from one successful opener write
 * (R03.5). A delete answer carries no such field, so only an explicit `true`
 * counts.
 * @param answer - the decoded successful response body.
 * @returns whether the Host said the argument template is ignored.
 */
function argsIgnoredOf(answer: unknown): boolean {
  if (typeof answer !== 'object' || answer === null) return false
  return (answer as { argsIgnored?: unknown }).argsIgnored === true
}

/**
 * Turn a caught mutation failure into its code, message, and raw details.
 * @param error - thrown `ApiError` or transport error.
 * @returns the failure the form localizes.
 */
function mutationFailure(error: unknown): OpenerMutationFailure {
  if (error instanceof ApiError) {
    return { code: error.code, message: error.message, details: error.details }
  }
  return {
    code: 'request-failed',
    message: error instanceof Error ? error.message : String(error),
    details: undefined,
  }
}

/**
 * Return the store to `idle`, dropping any in-flight response (R01.25).
 */
export function resetConfigStore(): void {
  generation += 1
  inFlightController?.abort()
  inFlightController = undefined
  inFlightLoad = undefined
  inFlightSave = undefined
  inFlightMutation = undefined
  state = { status: 'idle' }
  for (const listener of [...listeners]) listener()
}

/**
 * Turn a caught request failure into the store's error shape.
 * @param error - thrown `ApiError` or transport error.
 * @returns code, message, and the config path and issues when the Host reported them.
 */
function storeError(error: unknown): ConfigStoreError {
  if (error instanceof ApiError) {
    const configPath = configPathOf(error.details)
    const issues = issuesOf(error.details)
    return {
      code: error.code,
      message: error.message,
      ...(configPath === undefined ? {} : { configPath }),
      ...(issues === undefined ? {} : { issues }),
    }
  }
  return {
    code: 'request-failed',
    message: error instanceof Error ? error.message : String(error),
  }
}

/**
 * Read `details.configPath` from a Host error body.
 * @param details - decoded `details` field.
 * @returns the absolute path, when present and non-empty.
 */
function configPathOf(details: unknown): string | undefined {
  if (typeof details !== 'object' || details === null || !('configPath' in details)) return undefined
  const path = (details as { configPath?: unknown }).configPath
  return typeof path === 'string' && path !== '' ? path : undefined
}

/**
 * Read `details.issues` from a Host error body and flatten it for display. The
 * Host forwards the schema validator's issues; a path segment array becomes a
 * dotted location, and anything that is not an issue object is dropped.
 * @param details - decoded `details` field.
 * @returns the normalized issues, or undefined when the Host sent none.
 */
function issuesOf(details: unknown): readonly ConfigIssue[] | undefined {
  if (typeof details !== 'object' || details === null || !('issues' in details)) return undefined
  const raw = (details as { issues?: unknown }).issues
  if (!Array.isArray(raw)) return undefined
  const issues: ConfigIssue[] = []
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue
    const message = (item as { message?: unknown }).message
    if (typeof message !== 'string' || message === '') continue
    issues.push({ path: issuePathOf((item as { path?: unknown }).path), message })
  }
  return issues.length === 0 ? undefined : issues
}

/**
 * Join a schema issue path into its dotted location.
 * @param path - issue path such as `['openers', 0, 'exe']`.
 * @returns the dotted location, or an empty string when the issue is global.
 */
function issuePathOf(path: unknown): string {
  if (!Array.isArray(path)) return ''
  return path.map((segment) => String(segment)).join('.')
}
