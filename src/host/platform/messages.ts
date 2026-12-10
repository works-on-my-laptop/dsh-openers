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
