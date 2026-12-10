/**
 * Refusal copy for platform actions this build does not implement. Every message
 * names the platform so the failure dialog is actionable, and none of them claims
 * which platforms the plugin supports (R03.1).
 */

/**
 * The message an open route reports when its platform has no launcher yet.
 * @param platform - `process.platform` value.
 * @returns a readable unsupported message.
 */
export function unsupportedPlatformMessage(platform: string): string {
  return `launching openers is not supported on ${platform}; this build has no launch implementation for it`
}

/**
 * The message an open-config route reports when its platform has no
 * implementation yet.
 * @param platform - `process.platform` value.
 * @returns a readable unsupported message.
 */
export function unsupportedOpenConfigMessage(platform: string): string {
  return `opening the config folder is not supported on ${platform}; this build has no implementation for it`
}

/**
 * The message the open-config route reports on a platform whose file manager
 * needs a desktop session and has none (R03.13). It names the missing variables
 * so the user can tell "no display" from "no implementation".
 * @param platform - `process.platform` value.
 * @returns a readable unsupported message.
 */
export function noDesktopSessionMessage(platform: string): string {
  return `opening the config folder on ${platform} needs a desktop session, but neither DISPLAY nor WAYLAND_DISPLAY is set`
}
