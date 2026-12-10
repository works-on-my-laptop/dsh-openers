/**
 * The wire error-code vocabulary (R01.18, R01.19). The Host answers every
 * failure as `{code, message, details?}`, and the Client localizes the code
 * through its `failure.type.<code>` dictionary entries instead of showing the
 * identifier or parsing the Host message.
 *
 * Keeping the complete list here makes coverage mechanical: the locale test
 * requires one non-empty entry per code in both dictionaries, and the
 * error-code test compares this list with the codes the Host source really
 * emits. Add a code here only together with its copy and, when applicable, the
 * emitting route or type.
 */

/** Every code the Host can put on the wire, grouped by emitter. */
export const HOST_ERROR_CODES = [
  // Config repository: reads and the serialized atomic writes (R01.16).
  'config-invalid',
  'config-version-unsupported',
  'config-write-failed',
  'revision-conflict',
  // Opener field validation (R01.10); `details` carries `{field, reason}`.
  'invalid-opener',
  // Shared request rules: trust fence, method, JSON, and body ceiling (R01.18).
  'unauthorized',
  'forbidden',
  'method-not-allowed',
  'unsupported-media-type',
  'payload-too-large',
  'route-not-found',
  'invalid-body',
  // Write bodies whose shape the route validates itself.
  'invalid-entries',
  'invalid-order',
  // Open route: opener state, directory checks, and the platform call (R01.13).
  'opener-not-found',
  'opener-disabled',
  'opener-unavailable',
  'path-not-absolute',
  'path-not-found',
  'launch-failed',
  // Open-config route (R01.24).
  'config-not-found',
  'open-config-failed',
  // Platform seam: a non-Windows host refuses launch and open-config (R01.20).
  'unsupported',
  // Icon chain and icon preview, which answer 404 and let the Client fall back
  // to its inline glyph (R01.12).
  'icon-not-configured',
  'icon-unsupported',
  'icon-unreadable',
  'exe-missing',
  'exe-not-absolute',
  'exe-not-found',
  'exe-not-launchable',
  'icon-not-absolute',
  'icon-not-found',
] as const

/** One code the Host can put on the wire. */
export type HostErrorCode = (typeof HOST_ERROR_CODES)[number]

/**
 * Codes the Client synthesizes when no Host answer exists: a transport failure
 * (`request-failed`) and a mutation attempted before the view was loaded
 * (`config-unavailable`). They are localized exactly like Host codes.
 */
export const CLIENT_ERROR_CODES = ['request-failed', 'config-unavailable'] as const

/** One code the Client can synthesize. */
export type ClientErrorCode = (typeof CLIENT_ERROR_CODES)[number]

/** Every code a localized surface may have to name. */
export const ALL_ERROR_CODES = [...HOST_ERROR_CODES, ...CLIENT_ERROR_CODES] as const

/** One known error code, Host or Client. */
export type ErrorCode = (typeof ALL_ERROR_CODES)[number]
