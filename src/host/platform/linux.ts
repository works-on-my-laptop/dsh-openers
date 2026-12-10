/**
 * Linux implementation of the platform seam (R03.1, R03.2).
 *
 * Path checks follow POSIX rules. A launchable target is an existing regular
 * file that also carries the executable bit; the bit check is injectable so the
 * rule can be tested on hosts whose filesystem does not model POSIX modes.
 * Icon extraction answers `null` for now, and launching and opening the config
 * folder refuse with `PlatformUnsupportedError` until their implementations
 * land.
 */
import { accessSync, constants } from 'node:fs'
import { posix } from 'node:path'
import { exists, isDirectory, isFile } from './checks'
import { unsupportedOpenConfigMessage, unsupportedPlatformMessage } from './messages'
import { type Platform, PlatformUnsupportedError } from './types'

/**
 * The default executable-bit check: `accessSync` with `X_OK`, which asks the
 * filesystem exactly what an exec call would.
 * @param path - candidate regular file.
 * @returns true when the current user may execute the path.
 */
function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK)
    return true
  } catch {
    // Missing, unreadable, or simply not executable: all mean "cannot launch".
    return false
  }
}

/** What the Linux adapter lets tests replace. */
export interface LinuxPlatformOptions {
  /** Absolute-path rule; defaults to POSIX rules, this platform's own. */
  readonly isAbsolute?: (path: string) => boolean
  /** Existence check; defaults to a real `stat`. */
  readonly exists?: (path: string) => boolean
  /** Regular-file check; defaults to a real `stat`. */
  readonly isFile?: (path: string) => boolean
  /** Directory check; defaults to a real `stat`. */
  readonly isDirectory?: (path: string) => boolean
  /** Executable-bit check; defaults to `accessSync(path, X_OK)`. */
  readonly isExecutable?: (path: string) => boolean
}

/**
 * Build the Linux platform adapter.
 * @param options - optional path-check and executable-bit seams for tests.
 * @returns the platform implementation.
 */
export function createLinuxPlatform(options: LinuxPlatformOptions = {}): Platform {
  const existsPath = options.exists ?? exists
  const isFilePath = options.isFile ?? isFile
  const isDirectoryPath = options.isDirectory ?? isDirectory
  const isExecutablePath = options.isExecutable ?? isExecutable
  return {
    kind: 'linux',
    isAbsolute: options.isAbsolute ?? posix.isAbsolute,
    isDirectory: isDirectoryPath,
    isFile: isFilePath,
    exists: existsPath,
    isLaunchable: (path) => isFilePath(path) && isExecutablePath(path),
    // Icon extraction arrives with the Linux implementation (R03.10).
    extractProgramIcon: async () => null,
    launch: async () => {
      throw new PlatformUnsupportedError(unsupportedPlatformMessage('linux'))
    },
    openConfig: async () => {
      throw new PlatformUnsupportedError(unsupportedOpenConfigMessage('linux'))
    },
  }
}
