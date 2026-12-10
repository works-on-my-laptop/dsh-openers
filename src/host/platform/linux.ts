/**
 * Linux implementation of the platform seam (R03.1, R03.2).
 *
 * Path checks follow POSIX rules. A launchable target is an existing regular
 * file that also carries the executable bit; the bit check is injectable so the
 * rule can be tested on hosts whose filesystem does not model POSIX modes.
 *
 * A launch starts the configured executable directly with the workspace as its
 * working directory. There is no Job object to escape on POSIX: `detached` gives
 * the child its own process group, `unref` drops the handle, and the launch
 * settles on `spawn` instead of waiting for exit, so closing the Host leaves the
 * application running (R03.6, R03.8). A `.desktop` target is not read for its
 * `Exec=` line here; it only ever reaches this adapter as a plain path, and the
 * locator arrives separately (R03.7).
 *
 * Opening the config folder runs `xdg-open <directory>`. `xdg-open` only works
 * with a desktop session, so when neither `DISPLAY` nor `WAYLAND_DISPLAY` is set
 * the adapter refuses with `PlatformUnsupportedError` instead of starting a
 * helper that can only fail silently (R03.13).
 */
import { spawn } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { posix } from 'node:path'
import { exists, isDirectory, isFile } from './checks'
import { launchEnvironment } from './environment'
import { noDesktopSessionMessage } from './messages'
import { startProcess } from './spawn'
import type { Platform, ProcessOptions, SpawnFn } from './types'
import { PlatformUnsupportedError } from './types'

/** The desktop session variables `xdg-open` needs at least one of (R03.13). */
const DESKTOP_SESSION_ENV = ['DISPLAY', 'WAYLAND_DISPLAY'] as const

/** The executable that opens a directory in the desktop file manager (R03.13). */
export const XDG_OPEN_EXE = 'xdg-open'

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

/**
 * Whether the environment names a desktop session `xdg-open` can talk to.
 * @param env - environment to inspect, usually the injected `process.env`.
 * @returns true when `DISPLAY` or `WAYLAND_DISPLAY` carries a value.
 */
function hasDesktopSession(env: NodeJS.ProcessEnv): boolean {
  return DESKTOP_SESSION_ENV.some((name) => (env[name] ?? '') !== '')
}

/** Default spawn: the real Node implementation, kept behind the SpawnFn seam. */
const realSpawn: SpawnFn = (command, args, options) => spawn(command, args, options)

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
  /** Spawn seam for launching and opening the config folder; defaults to `node:child_process.spawn`. */
  readonly spawn?: SpawnFn
  /** Base environment; defaults to `process.env`. Used for the launch and the desktop-session check. */
  readonly env?: NodeJS.ProcessEnv
}

/**
 * Start one opener directly and stop waiting for it (R03.6, R03.8). `detached`
 * gives the child its own process group so closing the Host does not signal it,
 * and the shared `startProcess` step unrefs it once Node reports the spawn.
 * @param spawnImpl - spawn seam.
 * @param env - base environment before credential filtering.
 * @param exe - executable path.
 * @param argv - argument array.
 * @param cwd - workspace directory; also the opener's working directory.
 * @returns resolves once the opener exists, rejects when it cannot start.
 */
function launchProcess(
  spawnImpl: SpawnFn,
  env: NodeJS.ProcessEnv,
  exe: string,
  argv: readonly string[],
  cwd: string,
): Promise<void> {
  const options: ProcessOptions = {
    cwd,
    detached: true,
    stdio: 'ignore',
    // A console window only exists on Windows; nothing flashes on Linux.
    windowsHide: false,
    env: launchEnvironment(env),
  }
  return startProcess(spawnImpl, exe, argv, options)
}

/**
 * Open one absolute directory through `xdg-open` (R03.13). A missing desktop
 * session is a refusal, not a spawned helper: `xdg-open` would only exit
 * non-zero after the call had already been reported as sent.
 * @param spawnImpl - spawn seam.
 * @param env - base environment; also the desktop-session check.
 * @param directory - absolute config directory.
 * @returns resolves after `xdg-open` starts, rejects when it cannot start.
 */
async function openConfigWith(spawnImpl: SpawnFn, env: NodeJS.ProcessEnv, directory: string): Promise<void> {
  if (!hasDesktopSession(env)) {
    throw new PlatformUnsupportedError(noDesktopSessionMessage('linux'))
  }
  const options: ProcessOptions = {
    cwd: directory,
    detached: false,
    stdio: 'ignore',
    windowsHide: false,
    env: launchEnvironment(env),
  }
  return startProcess(spawnImpl, XDG_OPEN_EXE, [directory], options)
}

/**
 * Build the Linux platform adapter.
 * @param options - optional path-check, executable-bit, spawn, and environment seams for tests.
 * @returns the platform implementation.
 */
export function createLinuxPlatform(options: LinuxPlatformOptions = {}): Platform {
  const existsPath = options.exists ?? exists
  const isFilePath = options.isFile ?? isFile
  const isDirectoryPath = options.isDirectory ?? isDirectory
  const isExecutablePath = options.isExecutable ?? isExecutable
  const spawnImpl = options.spawn ?? realSpawn
  const env = options.env ?? process.env
  return {
    kind: 'linux',
    isAbsolute: options.isAbsolute ?? posix.isAbsolute,
    isDirectory: isDirectoryPath,
    isFile: isFilePath,
    exists: existsPath,
    isLaunchable: (path) => isFilePath(path) && isExecutablePath(path),
    // Icon extraction arrives with the Linux implementation (R03.10).
    extractProgramIcon: async () => null,
    launch: (exe, argv, cwd) => launchProcess(spawnImpl, env, exe, argv, cwd),
    openConfig: (directory) => openConfigWith(spawnImpl, env, directory),
  }
}
