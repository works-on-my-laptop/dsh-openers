/**
 * Platform selection for the Host (R01.20). v1 ships Windows; every other
 * platform still answers path checks (they are plain filesystem facts) but
 * refuses launch and open-config with a clear `unsupported` failure and answers
 * no exe icon instead of crashing.
 */
import { isAbsolute } from 'node:path'
import { isDirectory, isFile } from './checks'
import { type Platform, PlatformUnsupportedError } from './types'
import { createWindowsPlatform } from './windows'

export { buildCommandLine } from './command-line'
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

/**
 * The message a non-Windows open route reports.
 * @param platform - `process.platform` value.
 * @returns a readable unsupported message.
 */
export function unsupportedPlatformMessage(platform: string): string {
  return `launching openers is not supported on ${platform}; dsh-openers currently supports Windows only`
}

/**
 * The message a non-Windows open-config route reports.
 * @param platform - `process.platform` value.
 * @returns a readable unsupported message.
 */
export function unsupportedOpenConfigMessage(platform: string): string {
  return `opening the config folder is not supported on ${platform}; dsh-openers currently supports Windows only`
}

/**
 * Choose the platform implementation.
 * @param platform - platform identifier; defaults to the running process.
 * @returns the Windows adapter, or an adapter that refuses launch and open-config and answers no exe icon.
 */
export function createPlatform(platform: NodeJS.Platform = process.platform): Platform {
  if (platform === 'win32') return createWindowsPlatform()
  return {
    kind: 'unsupported',
    isAbsolute,
    isDirectory,
    isFile,
    launch: async () => {
      throw new PlatformUnsupportedError(unsupportedPlatformMessage(platform))
    },
    extractExeIcon: async () => null,
    openConfig: async () => {
      throw new PlatformUnsupportedError(unsupportedOpenConfigMessage(platform))
    },
  }
}
