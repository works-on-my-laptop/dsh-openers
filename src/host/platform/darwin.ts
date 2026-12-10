/**
 * macOS implementation of the platform seam (R03.1, R03.2).
 *
 * Path checks follow POSIX rules. A launchable target is an existing regular
 * file — an executable, which keeps argument templates working — or an
 * existing directory whose name ends in `.app`, the bundle form Finder exposes.
 * Icon extraction answers `null` for now; launching and opening the config
 * folder refuse with `PlatformUnsupportedError` until their implementations
 * land, so the route still reports a clear `unsupported` failure.
 */
import { posix } from 'node:path'
import { exists, isDirectory, isFile } from './checks'
import { unsupportedOpenConfigMessage, unsupportedPlatformMessage } from './messages'
import { type Platform, PlatformUnsupportedError } from './types'

/** What the macOS adapter lets tests replace. */
export interface DarwinPlatformOptions {
  /** Absolute-path rule; defaults to POSIX rules, this platform's own. */
  readonly isAbsolute?: (path: string) => boolean
  /** Existence check; defaults to a real `stat`. */
  readonly exists?: (path: string) => boolean
  /** Regular-file check; defaults to a real `stat`. */
  readonly isFile?: (path: string) => boolean
  /** Directory check; defaults to a real `stat`. */
  readonly isDirectory?: (path: string) => boolean
}

/** The bundle suffix macOS treats as one launchable application (R03.2). */
const APPLICATION_SUFFIX = '.app'

/**
 * Build the macOS platform adapter.
 * @param options - optional path-check seams for tests.
 * @returns the platform implementation.
 */
export function createDarwinPlatform(options: DarwinPlatformOptions = {}): Platform {
  const existsPath = options.exists ?? exists
  const isFilePath = options.isFile ?? isFile
  const isDirectoryPath = options.isDirectory ?? isDirectory
  return {
    kind: 'darwin',
    isAbsolute: options.isAbsolute ?? posix.isAbsolute,
    isDirectory: isDirectoryPath,
    isFile: isFilePath,
    exists: existsPath,
    isLaunchable: (path) => isFilePath(path) || (path.endsWith(APPLICATION_SUFFIX) && isDirectoryPath(path)),
    // Icon extraction arrives with the macOS implementation (R03.9).
    extractProgramIcon: async () => null,
    launch: async () => {
      throw new PlatformUnsupportedError(unsupportedPlatformMessage('darwin'))
    },
    openConfig: async () => {
      throw new PlatformUnsupportedError(unsupportedOpenConfigMessage('darwin'))
    },
  }
}
