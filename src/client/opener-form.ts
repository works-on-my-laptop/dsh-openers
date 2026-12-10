/**
 * Pure add/edit form logic (R01.9, R01.10, R01.19): the textarea ↔ argument
 * array conversion, the form ↔ wire input conversion, and the Host error →
 * field/reason translation. No React and no DOM, so the rules are testable
 * without rendering anything.
 */
import { isApplicationBundle } from '../shared/application-bundle'
import type { OpenerView, PlatformKind } from '../shared/config'
import { OPENER_FIELDS, OPENER_REASONS, type OpenerField, type OpenerReason } from '../shared/opener-fields'
import { iconTextOf, unquotePath } from '../shared/path-text'
import type { OpenerInput } from './api'

/** The add/edit form's editable state. */
export interface OpenerFormValues {
  readonly name: string
  readonly exe: string
  readonly argsText: string
  readonly icon: string
  readonly enabled: boolean
}

/** The value a new form starts with; new openers are enabled (R01.3). */
export function emptyOpenerForm(): OpenerFormValues {
  return { name: '', exe: '', argsText: '', icon: '', enabled: true }
}

/**
 * Fill the form from one stored opener.
 * @param opener - the opener being edited.
 * @returns the form values.
 */
export function openerFormValues(opener: OpenerView): OpenerFormValues {
  return {
    name: opener.name,
    exe: opener.exe,
    argsText: argsToText(opener.args),
    icon: opener.icon ?? '',
    enabled: opener.enabled,
  }
}

/**
 * Render an argument array as one line per argument.
 * @param args - stored arguments.
 * @returns the textarea text.
 */
export function argsToText(args: readonly string[]): string {
  return args.join('\n')
}

/**
 * Turn the textarea back into an argument array. Blank lines are dropped and
 * surrounding whitespace is trimmed; `{path}` is preserved verbatim (R01.9).
 * @param text - textarea text.
 * @returns the argument array.
 */
export function textToArgs(text: string): string[] {
  return text
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line !== '')
}

/**
 * Build the wire input from the form. Names are trimmed and paths lose their
 * surrounding whitespace and one matching quote pair, so the Host receives what
 * the user meant; a blank icon means "no icon" (R01.10).
 * @param values - the form values.
 * @returns the opener input.
 */
export function openerInputOf(values: OpenerFormValues): OpenerInput {
  return {
    name: values.name.trim(),
    exe: unquotePath(values.exe),
    args: textToArgs(values.argsText),
    icon: iconTextOf(values.icon),
    enabled: values.enabled,
  }
}

/**
 * Whether the current form describes an argument template the launch form will
 * ignore (R03.5): only on macOS is a `.app` bundle started through `open -a`,
 * which forwards the workspace directory but never the template. The Host's
 * save answer is authoritative; this predicate uses the same facts the form
 * can see (platform, suffix, non-empty template) so the two agree.
 * @param values - the form's current exe and argument text.
 * @param platform - the Host platform from the config view (R03.1).
 * @returns whether a non-empty template will be ignored.
 */
export function argsIgnoredForBundle(
  values: Pick<OpenerFormValues, 'exe' | 'argsText'>,
  platform: PlatformKind,
): boolean {
  return platform === 'darwin' && isApplicationBundle(unquotePath(values.exe)) && textToArgs(values.argsText).length > 0
}

/** One field error to render beside its input. */
export interface OpenerFieldFailure {
  readonly field: OpenerField
  readonly message: string
}

/** What the dialog should render after a failed save. */
export interface OpenerFailureCopy {
  /** A message above the form, used for conflicts and unknown failures. */
  readonly form?: string
  /** A message beside one field, used for a known Host field/reason pair. */
  readonly field?: OpenerFieldFailure
}

/** The minimum Host failure shape the translation reads. */
export interface OpenerHostFailure {
  readonly code: string
  readonly details?: unknown
}

const KNOWN_FIELDS = new Set<string>(OPENER_FIELDS)
const KNOWN_REASONS = new Set<string>(OPENER_REASONS)

/**
 * Read a valid `{field, reason}` pair from the Host's `details`.
 * @param details - decoded error detail.
 * @returns the pair, or undefined when it is missing or unfamiliar.
 */
function fieldErrorOf(details: unknown): { field: OpenerField; reason: OpenerReason } | undefined {
  if (typeof details !== 'object' || details === null) return undefined
  const record = details as Record<string, unknown>
  if (typeof record.field !== 'string' || typeof record.reason !== 'string') return undefined
  if (!KNOWN_FIELDS.has(record.field) || !KNOWN_REASONS.has(record.reason)) return undefined
  return { field: record.field as OpenerField, reason: record.reason as OpenerReason }
}

/**
 * Translate one failed save into the copy the dialog shows (R01.19). A known
 * field/reason goes beside that field; a revision conflict is its own clear
 * inline message (ticket 05 owns the full refetch flow); everything else falls
 * back to one generic message.
 * @param failure - the Host code and optional details.
 * @param t - the `dsh-openers` translation function.
 * @returns the form-level and/or field-level copy.
 */
export function describeOpenerFailure(failure: OpenerHostFailure, t: DshClient.Translate): OpenerFailureCopy {
  if (failure.code === 'revision-conflict') return { form: t('openers.error.conflict') }
  if (failure.code === 'invalid-opener') {
    const fieldError = fieldErrorOf(failure.details)
    if (fieldError !== undefined) {
      return { field: { field: fieldError.field, message: t(`openers.error.reason.${fieldError.reason}`) } }
    }
  }
  return { form: t('openers.error.generic') }
}
