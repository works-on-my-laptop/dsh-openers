/**
 * Failure copy mapping (R01.14, R01.19). The Host answers a stable error
 * `code` plus a technical `message` and optional `details`; this module turns
 * that into the localized facts the failure dialog renders and copies, so the
 * dialog itself never branches on a Host code.
 *
 * It stays pure and React-free: the dialog subscribes to the failure store and
 * calls `describeFailure` on every render, which also re-localizes an open
 * dialog when the DSH language changes.
 */
import { ALL_ERROR_CODES } from '../shared/error-codes'

/** A Host failure reduced to the facts the dialog needs. */
export interface FailureReport {
  /** Stable Host error code, such as `launch-failed` or `config-invalid`. */
  readonly code: string
  /** Technical Host message; shown as the raw error when no reason is given. */
  readonly message: string
  /** Optional structured Host detail, such as `{ reason }` or `{ configPath }`. */
  readonly details?: unknown
}

/** What the caller knows about the attempt that failed. */
export interface FailureFacts {
  /** Opener display name; absent when no opener was launched (open-config). */
  readonly openerName?: string
  /** Absolute workspace directory the launch targeted; absent for config actions. */
  readonly directory?: string
  /** Re-run the failed action; present only when retrying is meaningful. */
  readonly retry?: () => void | Promise<void>
}

/** The extra action the dialog offers besides copying and dismissing. */
export type FailureAction = 'open-config' | 'retry'

/** Localized facts the dialog renders and the copy button writes. */
export interface FailureCopy {
  /** Dialog title. */
  readonly title: string
  /** Failure type, localized from the Host code. */
  readonly type: string
  /** Opener name, when the failure came from one. */
  readonly openerName?: string
  /** Workspace directory, when the failure came from a launch. */
  readonly directory?: string
  /** Raw technical error for the reader; never localized. */
  readonly rawError: string
  /** The one contextual action, when the failure is actionable. */
  readonly action?: FailureAction
  /** Everything a bug report needs, one line per fact. */
  readonly copyText: string
}

/** Host and Client codes with their own localized failure type (R01.19). */
export const FAILURE_TYPE_CODES: ReadonlySet<string> = new Set(ALL_ERROR_CODES)

/**
 * Config-related codes are resolved by fixing the config file, so their one
 * action is opening its folder. Everything else that can be retried offers a
 * retry.
 */
const CONFIG_ACTION_CODES: ReadonlySet<string> = new Set([
  'config-invalid',
  'config-version-unsupported',
  'opener-not-found',
  'opener-disabled',
  'opener-unavailable',
])

/**
 * The dictionary key naming one Host error code (R01.19). Unknown codes fall
 * back to a generic type instead of showing a raw identifier.
 * @param code - Host error code.
 * @returns the `failure.type.*` key for the current dictionaries.
 */
export function failureTypeKey(code: string): string {
  return FAILURE_TYPE_CODES.has(code) ? `failure.type.${code}` : 'failure.type.unknown'
}

/**
 * Choose the one contextual action for a failure (R01.14). Config-related
 * failures point at the config folder; retryable failures point at the captured
 * action. An unsupported platform is informational only, and a failure with no
 * captured action is not actionable.
 * @param code - Host error code.
 * @param canRetry - whether the caller captured a way to run the action again.
 * @returns the action to offer, or undefined when the dialog only informs.
 */
export function failureActionOf(code: string, canRetry: boolean): FailureAction | undefined {
  if (CONFIG_ACTION_CODES.has(code)) return 'open-config'
  if (code === 'unsupported') return undefined
  return canRetry ? 'retry' : undefined
}

/**
 * The raw technical error to show and copy. The Host sends its technical
 * `reason` in `details` when a friendly `message` would hide the cause; when it
 * is absent or not a string, the message itself is the technical fact.
 * @param report - the failing Host answer.
 * @returns the raw error text.
 */
export function rawFailureMessage(report: FailureReport): string {
  const reason = reasonOf(report.details)
  return reason ?? report.message
}

/**
 * Build the localized facts of one failure (R01.14).
 * @param report - the failing Host answer.
 * @param facts - opener name, directory, and the retry the caller captured.
 * @param t - translation function bound to the `dsh-openers` namespace.
 * @returns the dialog copy and its composed copy text.
 */
export function describeFailure(report: FailureReport, facts: FailureFacts, t: DshClient.Translate): FailureCopy {
  const type = t(failureTypeKey(report.code))
  const rawError = rawFailureMessage(report)
  const action = failureActionOf(report.code, facts.retry !== undefined)
  return {
    title: t('failure.title'),
    type,
    ...(facts.openerName === undefined ? {} : { openerName: facts.openerName }),
    ...(facts.directory === undefined ? {} : { directory: facts.directory }),
    rawError,
    ...(action === undefined ? {} : { action }),
    copyText: composeCopyText({ type, rawError, code: report.code, ...facts }, t),
  }
}

/**
 * Compose the text the Copy error button writes. Only the facts that exist are
 * included, so a config failure does not claim an opener or a directory.
 * @param facts - type, raw error, code, and the optional target facts.
 * @param t - translation function bound to the `dsh-openers` namespace.
 * @returns one line per fact, newline separated.
 */
function composeCopyText(
  facts: { readonly type: string; readonly rawError: string; readonly code: string } & FailureFacts,
  t: DshClient.Translate,
): string {
  const lines = [t('failure.copy.heading'), t('failure.copy.type', { type: facts.type })]
  if (facts.openerName !== undefined) lines.push(t('failure.copy.opener', { name: facts.openerName }))
  if (facts.directory !== undefined) lines.push(t('failure.copy.directory', { path: facts.directory }))
  lines.push(t('failure.copy.error', { message: facts.rawError }), t('failure.copy.code', { code: facts.code }))
  return lines.join('\n')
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
