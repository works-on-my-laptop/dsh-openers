/**
 * Windows implementation of the platform seam (R01.20). One launch is
 * `spawn(exe, argv, { cwd, detached, stdio: 'ignore', windowsHide: false,
 * env })` with an argument array — never a shell string, never a concatenated
 * command line. The child is unref'd after it exists, so a launched editor
 * does not keep the Host process alive.
 *
 * Opening the config file and extracting an exe icon both start PowerShell with
 * one constant script and hand every path through the environment: no
 * client-supplied path, no quoting, and no command string built from data
 * (R01.12, R01.18, R01.24).
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { isPngBytes } from '../png'
import { isDirectory, isFile } from './checks'
import type {
  IconSpawnFn,
  IconSpawnOptions,
  LaunchOptions,
  OpenConfigOptions,
  Platform,
  ProcessOptions,
  SpawnFn,
} from './types'

/**
 * Environment variables whose values are credentials, not launch context.
 * Matched at the end of the name; `SSH_AUTH_SOCK` is the one auth-shaped
 * variable a launched application may legitimately need, so it is kept.
 */
export const CREDENTIAL_ENV =
  /(?:API_?KEY|ACCESS_KEY|ACCESS_TOKEN|AUTH_TOKEN|SECRET|TOKEN|PASSWORD|CREDENTIALS?|PRIVATE_KEY|CONNECTION_STRING|DATABASE_URL)$/iu

/** The variable kept even though its name ends in `SOCK`-adjacent auth shape. */
const KEPT_AUTH_ENV = 'SSH_AUTH_SOCK'

/**
 * Copy an environment without credential-bearing variables (R01.13).
 * @param env - source environment, usually `process.env`.
 * @returns a new environment safe to hand to a launched application.
 */
export function launchEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([key]) => key === KEPT_AUTH_ENV || !CREDENTIAL_ENV.test(key)))
}

/** The child-process surface the launcher needs; `spawn`'s real return satisfies it. */
interface LaunchedProcess {
  once(event: 'spawn', listener: () => void): unknown
  once(event: 'error', listener: (error: Error) => void): unknown
  unref(): void
}

/** Default spawn: the real Node implementation, kept behind the SpawnFn seam. */
const realSpawn: SpawnFn = (command, args, options) => spawn(command, args, options)

/**
 * Start one detached process and settle when Node reports it exists.
 * @param spawnImpl - spawn seam; tests supply a fake.
 * @param command - executable to start.
 * @param argv - argument array.
 * @param options - full child options, already filtered.
 * @returns resolves after `spawn`, rejects on the process error event.
 */
function startProcess(
  spawnImpl: SpawnFn,
  command: string,
  argv: readonly string[],
  options: ProcessOptions,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    const child = spawnImpl(command, [...argv], options) as LaunchedProcess
    child.once('spawn', () => {
      if (settled) return
      settled = true
      child.unref()
      resolve()
    })
    child.once('error', (error) => {
      if (settled) return
      settled = true
      reject(error)
    })
  })
}

/**
 * Start one detached opener and settle when Node reports it exists.
 * @param spawnImpl - spawn seam.
 * @param env - base environment before credential filtering.
 * @param exe - executable path.
 * @param argv - argument array.
 * @param cwd - working directory, also the workspace path.
 * @returns resolves after `spawn`, rejects on the process error event.
 */
function launchDetached(
  spawnImpl: SpawnFn,
  env: NodeJS.ProcessEnv,
  exe: string,
  argv: readonly string[],
  cwd: string,
): Promise<void> {
  const options: LaunchOptions = {
    cwd,
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
    env: launchEnvironment(env),
  }
  return startProcess(spawnImpl, exe, argv, options)
}

/** The environment variable carrying the config path into PowerShell. */
const CONFIG_PATH_ENV = 'DSH_OPENERS_CONFIG_PATH'

/** The one constant PowerShell script; the path never enters this string. */
const OPEN_CONFIG_SCRIPT = `Start-Process -FilePath $env:${CONFIG_PATH_ENV}`

/**
 * Open one absolute path with its Windows file association. The script is a
 * constant, the path travels in the child environment, and PowerShell is asked
 * not to load a profile, so no shell parsing or string concatenation happens.
 * @param spawnImpl - spawn seam.
 * @param env - base environment before credential filtering.
 * @param path - absolute config path.
 * @returns resolves after PowerShell starts, rejects when it cannot start.
 */
function openConfigWith(spawnImpl: SpawnFn, env: NodeJS.ProcessEnv, path: string): Promise<void> {
  const options: OpenConfigOptions = {
    cwd: win32.dirname(path),
    detached: false,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...launchEnvironment(env), [CONFIG_PATH_ENV]: path },
  }
  return startProcess(
    spawnImpl,
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', OPEN_CONFIG_SCRIPT],
    options,
  )
}

/** The executable that runs the constant extraction script. */
export const POWERSHELL_EXE = 'powershell.exe'

/** Environment variable carrying the executable path to extract from. */
export const ICON_EXE_ENV = 'DSH_OPENERS_ICON_EXE'

/** Environment variable carrying the PNG file path to write. */
export const ICON_OUT_ENV = 'DSH_OPENERS_ICON_OUT'

/**
 * The constant PowerShell script. It reads both paths from the environment, so
 * no request data is interpolated into the script or the argument array.
 */
export const EXE_ICON_SCRIPT = [
  '$ErrorActionPreference = "Stop"',
  'Add-Type -AssemblyName System.Drawing',
  `$icon = [System.Drawing.Icon]::ExtractAssociatedIcon($env:${ICON_EXE_ENV})`,
  'if ($null -eq $icon) { exit 1 }',
  '$bitmap = $icon.ToBitmap()',
  `$bitmap.Save($env:${ICON_OUT_ENV}, [System.Drawing.Imaging.ImageFormat]::Png)`,
  '$bitmap.Dispose()',
  '$icon.Dispose()',
].join('; ')

/** The constant argument array; it carries no path and is never built from config data. */
export const EXE_ICON_ARGS = ['-NoProfile', '-NonInteractive', '-Command', EXE_ICON_SCRIPT] as const

/** The default icon spawn: the real Node implementation behind the seam. */
const realIconSpawn: IconSpawnFn = (command, args, options) => spawn(command, args, options)

/** What one extraction lets tests replace. */
export interface WindowsIconExtractionOptions {
  /** Spawn seam; defaults to `node:child_process.spawn`. */
  readonly spawn?: IconSpawnFn
  /** Base environment; defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv
  /** Temporary-directory factory; defaults to `mkdtemp` under the OS temp dir. */
  readonly createTemporaryDirectory?: () => string
  /** Output reader; defaults to `node:fs.readFileSync`. */
  readonly readFile?: (path: string) => Uint8Array
  /** Temporary-directory remover; defaults to `node:fs.rmSync`. */
  readonly removeDirectory?: (path: string) => void
}

/**
 * Wait for one extraction child to exit.
 * @param spawnImpl - spawn seam.
 * @param command - helper executable.
 * @param args - constant argument array.
 * @param options - environment and child options.
 * @returns the exit code, or null when the process ended without one.
 */
function waitForExit(
  spawnImpl: IconSpawnFn,
  command: string,
  args: readonly string[],
  options: IconSpawnOptions,
): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(command, args, options)
    child.once('exit', (code) => resolve(code))
    child.once('error', (error) => reject(error))
  })
}

/**
 * Extract one executable's icon as PNG bytes through Windows PowerShell and
 * `System.Drawing` (R01.12). The helper writes to a private temporary file; the
 * exe path and the output path are environment variables, never arguments.
 * Every failure — unsupported host, missing helper, non-zero exit, no output,
 * bytes that are not PNG — answers `null`, so the chain degrades to the generic
 * glyph instead of failing a route.
 * @param exe - absolute executable path from the opener config.
 * @param options - spawn, environment, and temporary-path seams for tests.
 * @returns PNG bytes, or null when this executable yields no icon.
 */
export async function extractWindowsExeIcon(
  exe: string,
  options: WindowsIconExtractionOptions = {},
): Promise<Uint8Array | null> {
  const spawnImpl = options.spawn ?? realIconSpawn
  const environment = options.env ?? process.env
  const createTemporaryDirectory =
    options.createTemporaryDirectory ?? (() => mkdtempSync(join(tmpdir(), 'dsh-openers-icon-')))
  const readFile = options.readFile ?? ((path: string) => readFileSync(path))
  const removeDirectory = options.removeDirectory ?? ((path: string) => rmSync(path, { recursive: true, force: true }))

  let directory: string | undefined
  try {
    directory = createTemporaryDirectory()
    const output = join(directory, 'icon.png')
    const exitCode = await waitForExit(spawnImpl, POWERSHELL_EXE, EXE_ICON_ARGS, {
      env: {
        ...launchEnvironment(environment),
        [ICON_EXE_ENV]: exe,
        [ICON_OUT_ENV]: output,
      },
      stdio: 'ignore',
      windowsHide: true,
    })
    if (exitCode !== 0) return null
    const bytes = readFile(output)
    return isPngBytes(bytes) ? bytes : null
  } catch {
    // Any failure to produce a PNG means "no exe icon", never a route failure.
    return null
  } finally {
    if (directory !== undefined) {
      try {
        removeDirectory(directory)
      } catch {
        // Cleanup is best-effort; the extraction result is already decided.
      }
    }
  }
}

/** What the Windows adapter lets tests replace. */
export interface WindowsPlatformOptions {
  /** Spawn seam for launching and opening the config file; defaults to `node:child_process.spawn`. */
  readonly spawn?: SpawnFn
  /** Spawn seam for icon extraction; defaults to `node:child_process.spawn`. */
  readonly iconSpawn?: IconSpawnFn
  /** Base environment; defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv
}

/**
 * Build the Windows platform adapter.
 * @param options - optional spawn, icon spawn, and environment seams for tests.
 * @returns the platform implementation.
 */
export function createWindowsPlatform(options: WindowsPlatformOptions = {}): Platform {
  const spawnImpl = options.spawn ?? realSpawn
  const iconSpawnImpl = options.iconSpawn ?? realIconSpawn
  const env = options.env ?? process.env
  return {
    kind: 'windows',
    isAbsolute: (path) => win32.isAbsolute(path),
    isDirectory,
    isFile,
    launch: (exe, argv, cwd) => launchDetached(spawnImpl, env, exe, argv, cwd),
    extractExeIcon: (exe) => extractWindowsExeIcon(exe, { spawn: iconSpawnImpl, env }),
    openConfig: (path) => openConfigWith(spawnImpl, env, path),
  }
}
