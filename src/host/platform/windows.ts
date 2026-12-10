/**
 * Windows implementation of the platform seam (R01.20).
 *
 * A launch goes through a short-lived, hidden PowerShell helper that asks WMI
 * `Win32_Process.Create` to start the opener. WMI is used because a plain
 * `spawn(..., { detached: true })` still inherits the Host's Job object
 * membership and is terminated together with the Host (R02.12), while a process
 * created by the WMI provider is outside that Job. The `lpCommandLine` is built
 * on the Host side by `buildCommandLine` — never inside the helper — and the
 * helper itself is one constant script whose data all travels through the
 * environment. When the helper cannot run at all, launch falls back to a direct
 * detached spawn so the action still works, at the cost of dying with the Host.
 *
 * Opening the config folder and extracting an exe icon both start PowerShell
 * with one constant script and hand every path through the environment: no
 * client-supplied path ever enters a command string (R01.12, R01.18, R01.24,
 * R02.7).
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { isPngBytes } from '../png'
import { exists, isDirectory, isFile } from './checks'
import { buildCommandLine } from './command-line'
import type {
  IconSpawnFn,
  IconSpawnOptions,
  LaunchHelperOptions,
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
  once(event: 'exit', listener: (code: number | null) => void): unknown
  once(event: 'error', listener: (error: Error) => void): unknown
  unref(): void
}

/** The executable that runs the constant launch helper. */
export const POWERSHELL_EXE = 'powershell.exe'

/** Environment variable carrying the workspace directory into the launch helper. */
export const LAUNCH_CWD_ENV = 'DSH_OPENERS_LAUNCH_CWD'

/** Environment variable carrying the command line built by `buildCommandLine`. */
export const LAUNCH_COMMAND_ENV = 'DSH_OPENERS_LAUNCH_COMMAND'

/** Environment variable carrying the filtered environment as a JSON array of `NAME=value`. */
export const LAUNCH_ENV_ENV = 'DSH_OPENERS_LAUNCH_ENV'

/** The helper's own failure exit code; the Host then falls back to a direct spawn. */
export const LAUNCH_HELPER_FAILED_EXIT = 254

/**
 * The constant launch helper. It reads the command line, the working directory,
 * and the environment from variables, asks WMI to create the process outside
 * the Host's Job object, and exits with the raw WMI result code (0 = started).
 * No executable, argument, or path is interpolated into this string.
 */
export const LAUNCH_SCRIPT = [
  '$ErrorActionPreference = "Stop"',
  'try {',
  "  $startup = ([wmiclass]'Win32_ProcessStartup').CreateInstance()",
  '  $startup.ShowWindow = 1',
  `  $startup.EnvironmentVariables = [string[]](ConvertFrom-Json $env:${LAUNCH_ENV_ENV})`,
  `  $result = ([wmiclass]'Win32_Process').Create($env:${LAUNCH_COMMAND_ENV}, $env:${LAUNCH_CWD_ENV}, $startup)`,
  '  if ($result.ReturnValue -ne 0) {',
  '    exit ([int]$result.ReturnValue)',
  '  }',
  '  exit 0',
  '} catch {',
  `  exit ${LAUNCH_HELPER_FAILED_EXIT}`,
  '}',
].join('\n')

/** The constant helper argument array; it carries no request data. */
export const LAUNCH_ARGS = ['-NoProfile', '-NonInteractive', '-Command', LAUNCH_SCRIPT] as const

/** Default spawn: the real Node implementation, kept behind the SpawnFn seam. */
const realSpawn: SpawnFn = (command, args, options) => spawn(command, args, options)

/**
 * Translate one non-zero WMI `Win32_Process.Create` result into a readable
 * reason (2 and 3 are permission failures, 9 is a missing path, everything else
 * keeps the raw code).
 * @param code - raw WMI return value.
 * @returns a sentence the route can put in `details.reason`.
 */
export function wmiLaunchFailureReason(code: number): string {
  if (code === 2 || code === 3) return `Windows denied access (WMI code ${code})`
  if (code === 9) return 'the executable or working directory does not exist (WMI code 9)'
  return `Windows could not create the process (WMI code ${code})`
}

/**
 * Turn a filtered environment into the `NAME=value` array WMI expects.
 * @param env - environment after credential filtering.
 * @returns one entry per defined variable.
 */
function wmiEnvironmentEntries(env: NodeJS.ProcessEnv): string[] {
  return Object.entries(env).flatMap(([name, value]) =>
    name === '' || value === undefined ? [] : [`${name}=${value}`],
  )
}

/**
 * Start one child process and settle when Node reports it exists.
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
 * Wait for the launch helper to exit so its exit code can decide whether the
 * opener was created and whether the fallback is needed.
 * @param spawnImpl - spawn seam.
 * @param command - helper executable.
 * @param args - constant helper argument array.
 * @param options - helper environment and child options.
 * @returns the helper's exit code, or null when it ended without one.
 */
function waitForLaunchExit(
  spawnImpl: SpawnFn,
  command: string,
  args: readonly string[],
  options: LaunchHelperOptions,
): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(command, [...args], options) as LaunchedProcess
    child.once('exit', (code) => resolve(code))
    child.once('error', (error) => reject(error))
  })
}

/**
 * Start one opener outside the Host's Job object through WMI (R02.12). The
 * helper is a constant script; every value it needs travels in the environment.
 * @param spawnImpl - spawn seam.
 * @param env - base environment before credential filtering.
 * @param exe - executable path.
 * @param argv - argument array.
 * @param cwd - workspace directory, also the opener's working directory.
 * @returns the helper's exit code; `LAUNCH_HELPER_FAILED_EXIT` means the helper
 * itself could not run.
 */
function launchThroughWmi(
  spawnImpl: SpawnFn,
  env: NodeJS.ProcessEnv,
  exe: string,
  argv: readonly string[],
  cwd: string,
): Promise<number | null> {
  const environment = launchEnvironment(env)
  const options: LaunchHelperOptions = {
    cwd,
    stdio: 'ignore',
    windowsHide: true,
    env: {
      ...environment,
      [LAUNCH_CWD_ENV]: cwd,
      [LAUNCH_COMMAND_ENV]: buildCommandLine(exe, argv),
      [LAUNCH_ENV_ENV]: JSON.stringify(wmiEnvironmentEntries(environment)),
    },
  }
  return waitForLaunchExit(spawnImpl, POWERSHELL_EXE, LAUNCH_ARGS, options)
}

/**
 * Start one opener as a direct child of the Host (the fallback path). Node's
 * `detached` gives the child its own process group but does not leave the
 * Host's Job object, so this process is killed together with the Host; it
 * exists only so launching still works when the WMI helper is unavailable.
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

/**
 * Start one opener, preferring the WMI path that survives the Host (R02.12).
 * A helper that cannot run falls back to the direct spawn; a WMI result that
 * rejected the actual launch is reported instead of silently falling back.
 * @param spawnImpl - spawn seam.
 * @param env - base environment before credential filtering.
 * @param exe - executable path.
 * @param argv - argument array.
 * @param cwd - working directory, also the workspace path.
 * @returns resolves once the opener exists, rejects when it cannot start.
 */
async function launchProcess(
  spawnImpl: SpawnFn,
  env: NodeJS.ProcessEnv,
  exe: string,
  argv: readonly string[],
  cwd: string,
): Promise<void> {
  let exitCode: number | null
  try {
    exitCode = await launchThroughWmi(spawnImpl, env, exe, argv, cwd)
  } catch {
    // The helper itself could not start (no PowerShell, spawn failure). Keep
    // launching with the direct spawn; that child dies with the Host's Job.
    return launchDetached(spawnImpl, env, exe, argv, cwd)
  }
  if (exitCode === 0) return
  if (exitCode === null) {
    throw new Error('the launch helper ended without an exit code')
  }
  if (exitCode === LAUNCH_HELPER_FAILED_EXIT) {
    // WMI was unavailable rather than the launch being invalid, so keep the
    // action working through the direct spawn instead of reporting a failure.
    return launchDetached(spawnImpl, env, exe, argv, cwd)
  }
  throw new Error(wmiLaunchFailureReason(exitCode))
}

/** The environment variable carrying the config directory into PowerShell. */
export const CONFIG_DIR_ENV = 'DSH_OPENERS_CONFIG_DIR'

/** The one constant PowerShell script; the directory never enters this string. */
const OPEN_CONFIG_SCRIPT = `Start-Process -FilePath $env:${CONFIG_DIR_ENV}`

/**
 * Open one absolute directory in Windows Explorer. `Start-Process` on a
 * directory opens the file manager, so the config folder shows up instead of
 * the file being handed to its default application. The script is a constant,
 * the directory travels in the child environment, and PowerShell is asked not
 * to load a profile, so no shell parsing or string concatenation happens.
 * @param spawnImpl - spawn seam.
 * @param env - base environment before credential filtering.
 * @param directory - absolute config directory.
 * @returns resolves after PowerShell starts, rejects when it cannot start.
 */
function openConfigWith(spawnImpl: SpawnFn, env: NodeJS.ProcessEnv, directory: string): Promise<void> {
  const options: OpenConfigOptions = {
    cwd: directory,
    detached: false,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...launchEnvironment(env), [CONFIG_DIR_ENV]: directory },
  }
  return startProcess(
    spawnImpl,
    POWERSHELL_EXE,
    ['-NoProfile', '-NonInteractive', '-Command', OPEN_CONFIG_SCRIPT],
    options,
  )
}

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

/** The media type `System.Drawing` always saves its extracted icon as (R03.11). */
const WINDOWS_ICON_MEDIA_TYPE = 'image/png'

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
  /** Spawn seam for launching and opening the config folder; defaults to `node:child_process.spawn`. */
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
    exists,
    // Windows launches existing regular files and nothing else (R03.2).
    isLaunchable: isFile,
    launch: (exe, argv, cwd) => launchProcess(spawnImpl, env, exe, argv, cwd),
    extractProgramIcon: async (launchable) => {
      const bytes = await extractWindowsExeIcon(launchable, { spawn: iconSpawnImpl, env })
      // The helper saves through `System.Drawing`, which only writes PNG.
      return bytes === null ? null : { bytes, mediaType: WINDOWS_ICON_MEDIA_TYPE }
    },
    openConfig: (directory) => openConfigWith(spawnImpl, env, directory),
  }
}
