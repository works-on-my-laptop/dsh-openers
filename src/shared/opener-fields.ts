/**
 * The opener form's field and reason vocabulary (R01.10, R01.19). The Host
 * rejects a draft with one field and one machine-stable reason; the Client
 * translates the pair. Both halves import this list, so the names cannot drift.
 */

/** The opener fields a form edit can invalidate, in form order. */
export const OPENER_FIELDS = ['name', 'exe', 'args', 'icon', 'enabled'] as const

/** One editable opener field. */
export type OpenerField = (typeof OPENER_FIELDS)[number]

/** Machine-stable validation reasons the Client localizes (R01.19). */
export const OPENER_REASONS = [
  'empty',
  'duplicate',
  'not-absolute',
  'not-found',
  'not-string',
  'not-boolean',
  'unsupported-extension',
] as const

/** One validation reason. */
export type OpenerReason = (typeof OPENER_REASONS)[number]

/** The image extensions an icon may carry (R01.10). */
export const ICON_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'svg'] as const

/** One icon extension. */
export type IconExtension = (typeof ICON_EXTENSIONS)[number]

/** Which field failed and why, ready for the wire `details`. */
export interface OpenerFieldError {
  readonly field: OpenerField
  readonly reason: OpenerReason
}
