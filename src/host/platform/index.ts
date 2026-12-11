/**
 * Platform selection for the Host (R01.20, R03.1). `win32`, `darwin`, and
 * `linux` get their own adapters; every other platform still answers path
 * checks (they are plain filesystem facts) but refuses launch and open-config
 * with a clear `unsupported` failure and answers no program icon instead of
 * crashing.
 */
import { isAbsolute } from 'node:path'
import { exists, isDirectory, isFile } from './checks'
import { createDarwinPlatform } from './darwin'
import { createLinuxPlatform } from './linux'
import { unsupportedOpenConfigMessage, unsupportedPlatformMessage } from './messages'
import { type Platform, PlatformUnsupportedError } from './types'
import { createWindowsPlatform } from './windows'

export { buildCommandLine } from './command-line'
export {
  createDarwinPlatform,
  type DarwinPlatformOptions,
  OPEN_APPLICATION_FLAG,
  OPEN_EXE,
} from './darwin'
export {
  type CommandLookup,
  DESKTOP_ENTRY_SUFFIX,
  pathCommandLookup,
  readDesktopExecutable,
  resolveDesktopExecutable,
} from './desktop'
export {
  type BundleIconFileSystem,
  type BundleIconOptions,
  ICNS_PNG_RECORD_PRIORITY,
  ICNS_SUFFIX,
  type InfoPlistReader,
  nodeBundleIconFileSystem,
  PLUTIL_CONVERT_ARGS,
  PLUTIL_EXE,
  type PlistDocumentOptions,
  readBundleIcon,
  readBundleIconName,
  readIcnsPng,
  readPlistDocument,
  resolveBundleIconPath,
} from './icns'
export { createLinuxPlatform, type LinuxPlatformOptions, XDG_OPEN_EXE } from './linux'
export {
  noDesktopSessionMessage,
  unsupportedOpenConfigMessage,
  unsupportedPlatformMessage,
} from './messages'
export {
  type IconProcess,
  type IconSpawnFn,
  type IconSpawnOptions,
  type LaunchHelperOptions,
  type LaunchOptions,
  type OpenConfigOptions,
  type Platform,
  PlatformUnsupportedError,
  type ProcessOptions,
  type ProgramIcon,
  type SpawnFn,
} from './types'
export {
  CONFIG_DIR_ENV,
  CREDENTIAL_ENV,
  createWindowsPlatform,
  EXE_ICON_ARGS,
  EXE_ICON_SCRIPT,
  extractWindowsExeIcon,
  ICON_EXE_ENV,
  ICON_OUT_ENV,
  LAUNCH_ARGS,
  LAUNCH_COMMAND_ENV,
  LAUNCH_CWD_ENV,
  LAUNCH_ENV_ENV,
  LAUNCH_HELPER_FAILED_EXIT,
  LAUNCH_SCRIPT,
  launchEnvironment,
  POWERSHELL_EXE,
  type WindowsIconExtractionOptions,
  type WindowsPlatformOptions,
  wmiLaunchFailureReason,
} from './windows'
export {
  DEFAULT_XDG_DATA_DIRECTORIES,
  type DesktopIconFileSystem,
  type DesktopIconOptions,
  nodeDesktopIconFileSystem,
  readDesktopIcon,
  readDesktopIconName,
  XDG_PIXMAPS_DIRECTORY,
} from './xdg-icons'

/**
 * Choose the platform implementation (R03.1).
 * @param platform - platform identifier; defaults to the running process.
 * @returns the matching adapter, or an adapter that refuses launch and
 * open-config and answers no program icon.
 */
export function createPlatform(platform: NodeJS.Platform = process.platform): Platform {
  if (platform === 'win32') return createWindowsPlatform()
  if (platform === 'darwin') return createDarwinPlatform()
  if (platform === 'linux') return createLinuxPlatform()
  return {
    kind: 'unsupported',
    isAbsolute,
    isDirectory,
    isFile,
    exists,
    // Without a launcher nothing on this platform is launchable; launch itself
    // reports the unsupported platform when the user asks for one anyway.
    isLaunchable: () => false,
    launch: async () => {
      throw new PlatformUnsupportedError(unsupportedPlatformMessage(platform))
    },
    extractProgramIcon: async () => null,
    openConfig: async () => {
      throw new PlatformUnsupportedError(unsupportedOpenConfigMessage(platform))
    },
  }
}
