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
 * application running (R03.6, R03.8). A `.desktop` target is located first
 * (R03.7): the entry only names the executable, and the opener's own template
 * remains the only source of argv.
 *
 * Opening the config folder runs `xdg-open <directory>`. `xdg-open` only works
 * with a desktop session, so when neither `DISPLAY` nor `WAYLAND_DISPLAY` is set
 * the adapter refuses with `PlatformUnsupportedError` instead of starting a
 * helper that can only fail silently (R03.13).
 *
 * A program icon is only available for a `.desktop` target (R03.10): the entry's
 * `Icon=` is resolved against the XDG data directories and `/usr/share/pixmaps`
 * by `./xdg-icons`. Every other target answers no icon, which the icon chain
 * renders as the generic glyph rather than an error.
 */
import { spawn } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { posix } from 'node:path'
import { exists, isDirectory, isFile } from './checks'
import { type CommandLookup, DESKTOP_ENTRY_SUFFIX, pathCommandLookup, readDesktopExecutable } from './desktop'
import { launchEnvironment } from './environment'
import { noDesktopSessionMessage } from './messages'
import { startProcess } from './spawn'
import type { Platform, ProcessOptions, ProgramIcon, SpawnFn } from './types'
import { PlatformUnsupportedError } from './types'
import { type DesktopIconFileSystem, readDesktopIcon } from './xdg-icons'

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
/** The directories searched when the environment carries no usable `PATH`. */
const FALLBACK_PATH_DIRECTORIES = ['/usr/local/sbin', '/usr/local/bin', '/usr/sbin', '/usr/bin', '/sbin', '/bin']

/**
 * Split `PATH` into the directories a bare command name is looked up in.
 * @param env - the environment carrying `PATH`.
 * @returns the non-empty entries, or the usual system directories when there are none.
 */
function searchDirectories(env: NodeJS.ProcessEnv): readonly string[] {
  const directories = (env.PATH ?? '').split(':').filter((entry) => entry !== '')
  return directories.length > 0 ? directories : FALLBACK_PATH_DIRECTORIES
}

function hasDesktopSession(env: NodeJS.ProcessEnv): boolean {
  return DESKTOP_SESSION_ENV.some((name) => (env[name] ?? '') !== '')
}

/**
 * The failure a `.desktop` launch reports when the entry locates no executable
 * (R03.7). Validation normally marks such an opener unavailable first; the
 * launch refuses anyway, so a stale entry cannot start something unintended.
 * @param entry - the configured `.desktop` path.
 * @returns a message naming the entry.
 */
function unresolvedDesktopEntryMessage(entry: string): string {
  return `the desktop entry does not locate an absolute executable: ${entry}`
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
  /** Desktop-entry locator; defaults to reading the file and resolving its executable (R03.7). */
  readonly resolveDesktopEntry?: (path: string) => string | null
  /** Where a `.desktop` entry's bare command name is resolved; defaults to `PATH` from `env` (R03.7). */
  readonly commandLookup?: CommandLookup
  /** Spawn seam for launching and opening the config folder; defaults to `node:child_process.spawn`. */
  readonly spawn?: SpawnFn
  /** Base environment; defaults to `process.env`. Used for the launch, the desktop-session check, and icon lookup. */
  readonly env?: NodeJS.ProcessEnv
  /** Icon filesystem seam; defaults to `node:fs` (R03.10). */
  readonly iconFileSystem?: DesktopIconFileSystem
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
  const lookup = options.commandLookup ?? pathCommandLookup(searchDirectories(env))
  const resolveDesktop = options.resolveDesktopEntry ?? ((path: string) => readDesktopExecutable(path, lookup))

  /**
   * The icon a `.desktop` target names (R03.10). Only a desktop entry carries
   * an `Icon=` key, so every other launchable target answers no icon.
   * @param path - configured opener target.
   * @returns the icon bytes and media type, or null when there is none.
   */
  function programIcon(path: string): ProgramIcon | null {
    if (!path.endsWith(DESKTOP_ENTRY_SUFFIX)) return null
    return readDesktopIcon(path, { env, fileSystem: options.iconFileSystem })
  }

  /**
   * The executable a launchable target names (R03.7). A plain path is its own
   * executable when it carries the executable bit; a `.desktop` entry is read
   * and counts only when its target is itself a launchable regular file.
   * @param path - configured opener target.
   * @returns the path to start, or null when this platform cannot start it.
   */
  function launchTarget(path: string): string | null {
    if (!isFilePath(path)) return null
    if (!path.endsWith(DESKTOP_ENTRY_SUFFIX)) return isExecutablePath(path) ? path : null
    const target = resolveDesktop(path)
    if (target === null) return null
    return isFilePath(target) && isExecutablePath(target) ? target : null
  }

  return {
    kind: 'linux',
    isAbsolute: options.isAbsolute ?? posix.isAbsolute,
    isDirectory: isDirectoryPath,
    isFile: isFilePath,
    exists: existsPath,
    isLaunchable: (path) => launchTarget(path) !== null,
    extractProgramIcon: async (launchable) => programIcon(launchable),
    launch: async (exe, argv, cwd) => {
      if (!exe.endsWith(DESKTOP_ENTRY_SUFFIX)) return launchProcess(spawnImpl, env, exe, argv, cwd)
      const target = resolveDesktop(exe)
      if (target === null) throw new Error(unresolvedDesktopEntryMessage(exe))
      return launchProcess(spawnImpl, env, target, argv, cwd)
    },
    openConfig: (directory) => openConfigWith(spawnImpl, env, directory),
  }
}
