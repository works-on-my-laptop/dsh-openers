/**
 * The Host-side config repository (R01.1, R01.11, R01.16, R01.17). Every read
 * goes to disk: the plugin never caches the document, so an edit made outside
 * DSH is visible on the next request without a restart.
 *
 * Read-time validation is structural, plus removing quotes a path may carry.
 * An opener this platform cannot launch marks that one entry unavailable; it
 * never invalidates the rest of the document, so a config written on another
 * platform still loads (R03.14).
 *
 * Writes are serialized through one promise queue and applied atomically:
 * a complete document is written to a temporary file in the same directory,
 * then renamed over `settings.json`. A failed write or replace therefore
 * leaves the previous bytes untouched, and no reader can observe a partial
 * document. A write never starts from memory — it re-reads the stored document
 * first, so a stale `revision` is a conflict and an invalid document is never
 * overwritten.
 */
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import {
  buildConfigView,
  CONFIG_VERSION,
  type ConfigDocument,
  type ConfigView,
  defaultConfigDocument,
  type Entries,
  type Opener,
} from '../shared/config'
import { iconTextOf, unquotePath } from '../shared/path-text'
import { ConfigDocumentSchema } from '../shared/schema'
import type { Platform } from './platform'

/** Structured failures a read can report (R01.18). */
export const CONFIG_FAILURE_CODES = ['config-invalid', 'config-version-unsupported', 'config-write-failed'] as const

/** One structured config failure code. */
export type ConfigFailureCode = (typeof CONFIG_FAILURE_CODES)[number]

/** A structured config failure, ready for the wire error shape. */
export interface ConfigFailure {
  readonly ok: false
  readonly code: ConfigFailureCode
  readonly message: string
  readonly details?: unknown
}

/** One repository read. */
export type ConfigReadResult = { readonly ok: true; readonly view: ConfigView } | ConfigFailure

/** A write whose expected revision no longer matches the stored document (R01.16). */
export interface RevisionConflict {
  readonly ok: false
  readonly code: 'revision-conflict'
  readonly message: string
  readonly details: { readonly revision: number }
}

/**
 * A domain rejection raised inside a mutation after it has read the stored
 * document. The route maps its code to a client error, so validation and the
 * write decision live in the same serialized section.
 */
export interface MutationRejection {
  readonly ok: false
  readonly code: string
  readonly message: string
  readonly details?: unknown
}

/**
 * What a mutation proposes once it has seen the stored document. The proposal
 * is built — and may be rejected — inside the write queue, so a name check or
 * id generation can never race another writer.
 */
export type MutationProposal<T> =
  | { readonly ok: true; readonly openers: readonly Opener[]; readonly value: T }
  | MutationRejection

/** One repository write: the adopted view, a read/write failure, or a conflict. */
export type ConfigWriteResult = { readonly ok: true; readonly view: ConfigView } | ConfigFailure | RevisionConflict

/** One repository mutation: the adopted view and the value the mutation produced. */
export type MutationResult<T> =
  | { readonly ok: true; readonly view: ConfigView; readonly value: T }
  | MutationRejection
  | ConfigFailure
  | RevisionConflict

/** The config repository face the routes use. */
export interface ConfigRepository {
  /** Absolute path this repository reads and writes (R01.1). */
  readonly configPath: string
  /** Read and validate the document from disk, every call (R01.17). */
  read(): ConfigReadResult
  /**
   * Store a new entries object when the caller's revision is still current.
   * Serialized with every other write; the stored document is re-read inside
   * the queue so a concurrent writer can only win once (R01.16).
   * @param entries - the complete four-entry display-mode object.
   * @param expectedRevision - the revision the caller read.
   */
  saveEntries(entries: Entries, expectedRevision: number): Promise<ConfigWriteResult>
  /**
   * Mutate the opener list when the caller's revision is still current.
   * The proposal runs inside the write queue after the document is re-read, so
   * revision checks, name uniqueness, and id generation cannot race (R01.16).
   * @param expectedRevision - the revision the caller read.
   * @param propose - validates against the stored document and returns the
   * complete next opener list plus a value for the caller.
   */
  mutate<T>(
    expectedRevision: number,
    propose: (document: ConfigDocument) => MutationProposal<T>,
  ): Promise<MutationResult<T>>
}

/**
 * The byte-level filesystem seam. Injecting it keeps the atomic-write failure
 * paths honest: a test can make the replace fail and inspect the old bytes.
 */
export interface ConfigFileSystem {
  /** Read the whole file as UTF-8; throws when it cannot. */
  readFile(path: string): string
  /** Write the whole text to a file. */
  writeFile(path: string, data: string): void
  /** Rename one file over another. */
  rename(from: string, to: string): void
  /** Create a directory and its parents. */
  mkdir(directory: string): void
  /** Remove a file, best-effort; used to clean a temporary file. */
  unlink(path: string): void
}

/** What the repository depends on; all replaceable in tests. */
export interface ConfigRepositoryOptions {
  /** Absolute path of `settings.json`. */
  readonly configPath: string
  /** Platform used to mark openers launchable on this host and to name the Host platform (R03.1, R03.14). */
  readonly platform: Pick<Platform, 'isLaunchable' | 'kind'>
  /** Filesystem seam; defaults to `node:fs`. */
  readonly fileSystem?: Partial<ConfigFileSystem>
}

/** The default `node:fs` seam. */
const nodeFileSystem: ConfigFileSystem = {
  readFile: (path) => readFileSync(path, 'utf8'),
  writeFile: (path, data) => writeFileSync(path, data, 'utf8'),
  rename: (from, to) => renameSync(from, to),
  mkdir: (directory) => mkdirSync(directory, { recursive: true }),
  unlink: (path) => {
    try {
      unlinkSync(path)
    } catch {
      // A missing temporary file is already the desired state.
    }
  },
}

/** One read of the stored document, before the availability view is built. */
type DocumentReadResult = { readonly ok: true; readonly document: ConfigDocument } | ConfigFailure

/** Counter making the temporary file unique inside this process. */
let temporarySequence = 0

/**
 * Remove the quotes a path may still carry when it reached `settings.json`
 * without going through the form (R01.10). The next write persists the
 * normalized form; a path that becomes blank is rejected by the re-parse, so an
 * invalid document is never returned as if it were fine.
 * @param document - the parsed document.
 * @returns the same document with normalized opener paths.
 */
function normalizeOpenerPaths(document: ConfigDocument): ConfigDocument {
  return {
    ...document,
    openers: document.openers.map((opener) => ({
      ...opener,
      exe: unquotePath(opener.exe),
      icon: iconTextOf(opener.icon),
    })),
  }
}

/**
 * Build the config repository.
 * @param options - path, platform, and optional filesystem seam.
 * @returns a repository that reads the file on every call and serializes writes.
 */
export function createConfigRepository(options: ConfigRepositoryOptions): ConfigRepository {
  const fileSystem: ConfigFileSystem = { ...nodeFileSystem, ...options.fileSystem }
  /** Tail of the write queue; rejection is swallowed so one failure cannot poison it. */
  let writeQueue: Promise<unknown> = Promise.resolve()

  /**
   * Run one write after every earlier write settled. The queue survives a
   * rejection because only the tail's settlement is retained.
   * @param run - the serialized write body.
   * @returns the write result.
   */
  function enqueue<T>(run: () => T): Promise<T> {
    const task = writeQueue.then(run)
    writeQueue = task.then(
      () => undefined,
      () => undefined,
    )
    return task
  }

  const failure = (code: ConfigFailureCode, message: string, details?: unknown): ConfigFailure =>
    details === undefined ? { ok: false, code, message } : { ok: false, code, message, details }

  /**
   * Read and validate the stored document, including the failures a write must
   * refuse to overwrite (R01.15, R01.16).
   * @returns the parsed document, or the same structured failure a read reports.
   */
  function readDocument(): DocumentReadResult {
    let text: string
    try {
      text = fileSystem.readFile(options.configPath)
    } catch (error) {
      if (errorCode(error) === 'ENOENT') {
        return { ok: true, document: defaultConfigDocument() }
      }
      return failure(
        'config-invalid',
        `could not read the opener config at ${options.configPath}: ${messageOf(error)}`,
        { configPath: options.configPath },
      )
    }

    let document: unknown
    try {
      document = JSON.parse(text.replace(/^\uFEFF/u, ''))
    } catch (error) {
      return failure(
        'config-invalid',
        `the opener config at ${options.configPath} is not valid JSON: ${messageOf(error)}`,
        { configPath: options.configPath },
      )
    }
    if (!isRecord(document)) {
      return failure('config-invalid', `the opener config at ${options.configPath} must be a JSON object`, {
        configPath: options.configPath,
      })
    }

    const version = document.version
    if (typeof version !== 'number' || !Number.isInteger(version)) {
      return failure('config-invalid', 'the config "version" field must be an integer', {
        configPath: options.configPath,
      })
    }
    if (version !== CONFIG_VERSION) {
      return failure(
        'config-version-unsupported',
        `config version ${version} is not supported; this plugin reads version ${CONFIG_VERSION}`,
        { configPath: options.configPath },
      )
    }

    const parsed = ConfigDocumentSchema.safeParse(document)
    if (!parsed.success) {
      return failure('config-invalid', `the opener config at ${options.configPath} does not match the expected shape`, {
        configPath: options.configPath,
        issues: parsed.error.issues,
      })
    }
    const normalized = ConfigDocumentSchema.safeParse(normalizeOpenerPaths(parsed.data))
    if (!normalized.success) {
      return failure(
        'config-invalid',
        `the opener config at ${options.configPath} is not valid once path quotes are removed`,
        { configPath: options.configPath, issues: normalized.error.issues },
      )
    }
    return { ok: true, document: normalized.data }
  }

  /**
   * Replace the stored document through a temporary file in the same directory
   * (R01.16). The rename is the only operation readers can observe.
   * @param document - the complete document to store.
   */
  function writeDocument(document: ConfigDocument): void {
    const directory = dirname(options.configPath)
    fileSystem.mkdir(directory)
    temporarySequence += 1
    const temporary = join(directory, `.${basename(options.configPath)}.${process.pid}.${temporarySequence}.tmp`)
    try {
      fileSystem.writeFile(temporary, `${JSON.stringify(document, null, 2)}\n`)
      fileSystem.rename(temporary, options.configPath)
    } catch (error) {
      try {
        fileSystem.unlink(temporary)
      } catch {
        // Cleanup is best-effort; the original failure is the one that matters.
      }
      throw error
    }
  }

  /**
   * Read the stored document and check the caller's revision, inside the
   * serialized section. A conflict reports the revision that is actually stored.
   * @param expectedRevision - the revision the caller read.
   * @returns the current document, a read failure, or a conflict.
   */
  function loadForWrite(expectedRevision: number): DocumentReadResult | RevisionConflict {
    const current = readDocument()
    if (!current.ok) return current
    if (current.document.revision !== expectedRevision) {
      return {
        ok: false,
        code: 'revision-conflict',
        message: `the stored revision is ${current.document.revision}, not ${expectedRevision}; reload before saving`,
        details: { revision: current.document.revision },
      }
    }
    return current
  }

  /**
   * Write the next document and build its view. The revision always advances
   * by one and the rename is the only visible step (R01.16).
   * @param current - the document read inside the queue.
   * @param next - the openers and entries to store.
   * @param value - a value the caller asked the write to carry back.
   * @returns the adopted view and value, or a write failure.
   */
  function commitDocument<T>(
    current: { readonly document: ConfigDocument },
    next: { readonly openers: readonly Opener[]; readonly entries: Entries },
    value: T,
  ): { readonly ok: true; readonly view: ConfigView; readonly value: T } | ConfigFailure {
    const document: ConfigDocument = {
      version: CONFIG_VERSION,
      revision: current.document.revision + 1,
      openers: next.openers,
      entries: next.entries,
    }
    try {
      writeDocument(document)
    } catch (error) {
      return failure(
        'config-write-failed',
        `could not write the opener config at ${options.configPath}: ${messageOf(error)}`,
        { configPath: options.configPath },
      )
    }
    return {
      ok: true,
      view: buildConfigView(document, options.configPath, options.platform.kind, (opener) =>
        options.platform.isLaunchable(opener.exe),
      ),
      value,
    }
  }

  /**
   * The queued body of one entries write: reads the current revision, refuses
   * conflicts and invalid documents, and only then replaces the file.
   * @param entries - the complete four-entry display-mode object.
   * @param expectedRevision - the revision the caller read.
   * @returns the write result.
   */
  function saveNow(entries: Entries, expectedRevision: number): ConfigWriteResult {
    const current = loadForWrite(expectedRevision)
    if (!current.ok) return current
    const committed = commitDocument(current, { openers: current.document.openers, entries }, undefined)
    return committed.ok ? { ok: true, view: committed.view } : committed
  }

  /**
   * The queued body of one opener mutation. The proposal sees the document that
   * is about to be replaced, so validation and id generation serialize with
   * every other write.
   * @param expectedRevision - the revision the caller read.
   * @param propose - build the next opener list or reject the mutation.
   * @returns the mutation result.
   */
  function mutateNow<T>(
    expectedRevision: number,
    propose: (document: ConfigDocument) => MutationProposal<T>,
  ): MutationResult<T> {
    const current = loadForWrite(expectedRevision)
    if (!current.ok) return current
    const proposal = propose(current.document)
    if (!proposal.ok) return proposal
    return commitDocument(current, { openers: proposal.openers, entries: current.document.entries }, proposal.value)
  }

  return {
    configPath: options.configPath,
    read(): ConfigReadResult {
      const result = readDocument()
      if (!result.ok) return result
      return {
        ok: true,
        view: buildConfigView(result.document, options.configPath, options.platform.kind, (opener) =>
          options.platform.isLaunchable(opener.exe),
        ),
      }
    },
    saveEntries(entries: Entries, expectedRevision: number): Promise<ConfigWriteResult> {
      return enqueue(() => saveNow(entries, expectedRevision))
    },
    mutate<T>(
      expectedRevision: number,
      propose: (document: ConfigDocument) => MutationProposal<T>,
    ): Promise<MutationResult<T>> {
      return enqueue(() => mutateNow(expectedRevision, propose))
    },
  }
}

/**
 * Whether a parsed JSON value is a non-array object.
 * @param value - parsed value.
 * @returns true for a record.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Read a Node error code without trusting the thrown shape.
 * @param error - caught value.
 * @returns the string code, when present.
 */
function errorCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  const code = (error as { code?: unknown }).code
  return typeof code === 'string' ? code : undefined
}

/**
 * Turn a caught value into a message.
 * @param error - caught value.
 * @returns the error message or its string form.
 */
export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
