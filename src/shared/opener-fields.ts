/**
 * The opener form's field and reason vocabulary (R01.10, R01.19). The Host
 * rejects a draft with one field and one machine-stable reason; the Client
 * translates the pair. Both halves import this list, so the names cannot drift.
 */

/** The opener fields a form edit can invalidate, in form order. */
export const OPENER_FIELDS = ['name', 'exe', 'args', 'icon', 'enabled'] as const

/** One editable opener field. */
export type OpenerField = (typeof OPENER_FIELDS)[number]

/** Machine-stable validation reasons the Client localizes (R01.19, R03.3). */
export const OPENER_REASONS = [
  'empty',
  'duplicate',
  'not-absolute',
  'not-found',
  'not-launchable',
  'not-string',
  'not-boolean',
  'unsupported-extension',
] as const

/** One validation reason. */
export type OpenerReason = (typeof OPENER_REASONS)[number]

/**
 * The icon extensions the form accepts (R01.10, R02.11). Images and `.ico`
 * files are served as-is; `.exe` contributes its embedded icon.
 */
export const ICON_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'svg', 'ico', 'exe'] as const

/** One accepted icon extension. */
export type IconExtension = (typeof ICON_EXTENSIONS)[number]

/** Which field failed and why, ready for the wire `details`. */
export interface OpenerFieldError {
  readonly field: OpenerField
  readonly reason: OpenerReason
}
