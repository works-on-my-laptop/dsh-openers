/**
 * The one client store behind the failure dialog (R01.14). Every launch path
 * reports here — flat buttons, the openers popup, and the menu rows — so the
 * dialog is the single failure surface. Success never reaches this module:
 * a successful launch stays silent.
 *
 * The store keeps only the raw failure and its facts. Copy is composed at
 * render time (`failure-copy.ts`), so an open dialog re-localizes when the DSH
 * language changes. Closing remembers the failure it dismissed, so a repeated
 * report of the exact same failure cannot immediately reopen the dialog.
 */
import type { FailureFacts, FailureReport } from './failure-copy'

/** One failure the dialog may show. */
export interface FailureEntry {
  /** The failing Host answer. */
  readonly failure: FailureReport
  /** Opener/directory context and the retry the caller captured. */
  readonly facts: FailureFacts
  /** Identity of this failure; dismissal suppresses only an identical report. */
  readonly signature: string
}

/** The snapshot the dialog renders from. */
export interface FailureState {
  /** The failure currently shown, absent when no dialog is open. */
  readonly current?: FailureEntry
}

let state: FailureState = {}
/** The last dismissed failure; an identical repeat stays closed. */
let dismissedSignature: string | undefined
const listeners = new Set<() => void>()

/**
 * Replace the snapshot and notify every subscriber.
 * @param next - the next state.
 */
function setState(next: FailureState): void {
  state = next
  for (const listener of [...listeners]) listener()
}

/**
 * Read the current snapshot; stable between changes for `useSyncExternalStore`.
 * @returns the current state.
 */
export function getFailureState(): FailureState {
  return state
}

/**
 * Subscribe to failure changes.
 * @param listener - called after every state replacement.
 * @returns unsubscribe.
 */
export function subscribeFailureState(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/**
 * Report one failure and open the dialog, unless it is the failure the user
 * just dismissed (R01.14). A different failure replaces whatever is shown.
 * @param failure - the failing Host answer.
 * @param facts - opener name, directory, and the retry to offer.
 */
export function reportFailure(failure: FailureReport, facts: FailureFacts = {}): void {
  const signature = signatureOf(failure, facts)
  if (signature === dismissedSignature) return
  setState({ current: { failure, facts, signature } })
}

/**
 * Close the dialog and remember this failure so it cannot reopen on its own.
 * The dialog has no timer; only this action or a retry outcome closes it.
 */
export function dismissFailure(): void {
  const current = state.current
  if (current === undefined) return
  dismissedSignature = current.signature
  setState({})
}

/**
 * Run the action that failed again (R01.14). If it succeeds without reporting
 * a new failure, the dialog closes; a failure reports itself and replaces the
 * entry, so the dialog stays open with the fresh technical detail.
 * @returns settles when the retried action and its reporting finished.
 */
export async function retryFailure(): Promise<void> {
  const entry = state.current
  const retry = entry?.facts.retry
  if (entry === undefined || retry === undefined) return
  try {
    await retry()
  } catch {
    // The retried action owns its own failure reporting; a thrown error here
    // leaves the dialog as it was so the user can copy it or dismiss it.
    return
  }
  if (state.current === entry) setState({})
}

/**
 * Return the store to empty on plugin unload (R01.25), including the dismissed
 * signature so a later activation starts clean.
 */
export function resetFailureStore(): void {
  dismissedSignature = undefined
  setState({})
}

/**
 * Identify one failure report. Two reports of the same code, technical error,
 * and target are the same failure for the purpose of dismissal.
 * @param failure - the failing Host answer.
 * @param facts - the target facts.
 * @returns the stable signature.
 */
function signatureOf(failure: FailureReport, facts: FailureFacts): string {
  return [
    failure.code,
    failure.message,
    reasonOf(failure.details) ?? '',
    facts.openerName ?? '',
    facts.directory ?? '',
  ].join('\n')
}

/**
 * Read `details.reason` when the Host sent one.
 * @param details - decoded `details` field.
 * @returns the technical reason, or undefined when absent or not a string.
 */
function reasonOf(details: unknown): string | undefined {
  if (typeof details !== 'object' || details === null || !('reason' in details)) return undefined
  const reason = (details as { reason?: unknown }).reason
  return typeof reason === 'string' && reason !== '' ? reason : undefined
}
