/**
 * The macOS application-bundle suffix (R03.2, R03.4). Shared because the Host's
 * launch decision, the route's "arguments are ignored" marker, and the Client's
 * form hint must agree on what counts as a bundle.
 */

/** The suffix macOS treats as one launchable application bundle. */
export const APPLICATION_BUNDLE_SUFFIX = '.app'

/**
 * Whether a path names an application bundle by its suffix.
 * @param path - configured opener target.
 * @returns whether the path ends in `.app`.
 */
export function isApplicationBundle(path: string): boolean {
  return path.endsWith(APPLICATION_BUNDLE_SUFFIX)
}
