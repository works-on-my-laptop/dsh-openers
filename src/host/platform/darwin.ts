/**
 * macOS implementation of the platform seam (R03.1, R03.2, R03.4, R03.8, R03.9,
 * R03.13).
 *
 * Path checks follow POSIX rules. A launchable target is an existing regular
 * file — an executable, which keeps argument templates working — or an existing
 * directory whose name ends in `.app`, the bundle form Finder exposes.
 *
 * A launch has two forms (R03.4). A bundle is handed to
 * `open -a <bundle> -- <workspace>`, because LaunchServices is what knows how to
 * start it; that form forwards the workspace and has nowhere to put the
 * opener's argument template, which the route reports separately (R03.5). A
 * regular file is started directly with the argv built from the template,
 * exactly as on Windows. Both forms go through the shared `startProcess` step,
 * so the child is detached and the launch does not wait for it (R03.8).
 *
 * Opening the config folder runs `open <directory>` (R03.13).
 *
 * A program icon only exists for the bundle form (R03.9): `./icns` reads the
 * icon the bundle's `Info.plist` names and picks its highest-priority PNG
 * record. Anything else answers no icon, which the icon chain renders as the
 * generic glyph.
 */
import { spawn } from 'node:child_process'
import { posix } from 'node:path'
import { isApplicationBundle } from '../../shared/application-bundle'
import { exists, isDirectory, isFile } from './checks'
import { launchEnvironment } from './environment'
import { type BundleIconFileSystem, type InfoPlistReader, readBundleIcon, readPlistDocument } from './icns'
import { startProcess } from './spawn'
import type { Platform, ProcessOptions, SpawnFn } from './types'

/** The executable that hands a bundle or directory to macOS LaunchServices (R03.4, R03.13). */
export const OPEN_EXE = 'open'

/** The flag that names the application bundle to start (R03.4). */
export const OPEN_APPLICATION_FLAG = '-a'

/** Default spawn: the real Node implementation, kept behind the SpawnFn seam. */
const realSpawn: SpawnFn = (command, args, options) => spawn(command, args, options)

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
  /** Spawn seam for launching and opening the config folder; defaults to `node:child_process.spawn`. */
  readonly spawn?: SpawnFn
  /** Base environment; defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv
  /** Info.plist reader for icon extraction (R03.9); defaults to `plutil -convert xml1`. */
  readonly readInfoPlist?: InfoPlistReader
  /** Bundle filesystem seam for icon extraction (R03.9); defaults to `node:fs`. */
  readonly iconFileSystem?: BundleIconFileSystem
}

/**
 * Start one opener detached and stop waiting for it (R03.8). `detached` gives
 * the child its own process group so closing the Host does not signal it, and
 * the shared `startProcess` step unrefs it once Node reports the spawn.
 * @param spawnImpl - spawn seam.
 * @param env - base environment before credential filtering.
 * @param command - executable to start.
 * @param argv - argument array.
 * @param cwd - workspace directory; also the opener's working directory.
 * @returns resolves once the opener exists, rejects when it cannot start.
 */
function launchProcess(
  spawnImpl: SpawnFn,
  env: NodeJS.ProcessEnv,
  command: string,
  argv: readonly string[],
  cwd: string,
): Promise<void> {
  const options: ProcessOptions = {
    cwd,
    detached: true,
    stdio: 'ignore',
    // A console window only exists on Windows; nothing flashes on macOS.
    windowsHide: false,
    env: launchEnvironment(env),
  }
  return startProcess(spawnImpl, command, argv, options)
}

/**
 * Open one absolute directory through `open` (R03.13). The path is one
 * argument, never concatenated into a command string.
 * @param spawnImpl - spawn seam.
 * @param env - base environment before credential filtering.
 * @param directory - absolute config directory.
 * @returns resolves after `open` starts, rejects when it cannot start.
 */
function openConfigWith(spawnImpl: SpawnFn, env: NodeJS.ProcessEnv, directory: string): Promise<void> {
  const options: ProcessOptions = {
    cwd: directory,
    detached: false,
    stdio: 'ignore',
    windowsHide: false,
    env: launchEnvironment(env),
  }
  return startProcess(spawnImpl, OPEN_EXE, [directory], options)
}

/**
 * Build the macOS platform adapter.
 * @param options - optional path-check, spawn, and environment seams for tests.
 * @returns the platform implementation.
 */
export function createDarwinPlatform(options: DarwinPlatformOptions = {}): Platform {
  const existsPath = options.exists ?? exists
  const isFilePath = options.isFile ?? isFile
  const isDirectoryPath = options.isDirectory ?? isDirectory
  const spawnImpl = options.spawn ?? realSpawn
  const env = options.env ?? process.env
  const readInfoPlist = options.readInfoPlist ?? ((plistPath: string) => readPlistDocument(plistPath, { env }))

  /**
   * Whether a path names a real application bundle (R03.2): the suffix alone is
   * not enough, because a regular file may carry it too.
   * @param path - configured opener target.
   * @returns whether the path is an existing `.app` directory.
   */
  function isBundle(path: string): boolean {
    return isApplicationBundle(path) && isDirectoryPath(path)
  }

  return {
    kind: 'darwin',
    isAbsolute: options.isAbsolute ?? posix.isAbsolute,
    isDirectory: isDirectoryPath,
    isFile: isFilePath,
    exists: existsPath,
    isLaunchable: (path) => isFilePath(path) || isBundle(path),
    // R03.9: a bundle's own icon lives in the icns its Info.plist names. A
    // regular executable has no bundle icon, so it answers no icon here.
    extractProgramIcon: (launchable) =>
      isBundle(launchable)
        ? readBundleIcon(launchable, {
            readInfoPlist,
            fileSystem: options.iconFileSystem,
          })
        : Promise.resolve(null),
    launch: async (exe, argv, cwd) => {
      // R03.4: an existing .app directory starts through LaunchServices with the
      // workspace as the one thing to open; the configured argument template has
      // no place there. Anything else is a regular executable and keeps argv.
      const bundle = isBundle(exe)
      const target = bundle ? OPEN_EXE : exe
      const args = bundle ? [OPEN_APPLICATION_FLAG, exe, '--', cwd] : argv
      return launchProcess(spawnImpl, env, target, args, cwd)
    },
    openConfig: (directory) => openConfigWith(spawnImpl, env, directory),
  }
}
