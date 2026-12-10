/**
 * The platform seam (R01.20). Launching, opening the config folder, icon
 * extraction, and path validation sit behind this interface so the config
 * model, the routes, and the UI never carry a Windows-only assumption. Each
 * platform answers what it can launch (R03.2); implementations that cannot
 * launch yet still answer the path questions.
 */

/** Options common to every child process the platform starts. */
export interface ProcessOptions {
  /** Working directory for the child; omitted when the caller has none. */
  readonly cwd?: string
  /** Whether the child gets its own process group. */
  readonly detached?: boolean
  /** The platform never reads the child's output. */
  readonly stdio: 'ignore'
  /** Hide a console window the child would otherwise flash. */
  readonly windowsHide: boolean
  /** Environment for the child; credential variables are already filtered. */
  readonly env: NodeJS.ProcessEnv
}

/**
 * What the fallback `spawn` call for a launch receives when the WMI helper is
 * unavailable. This process stays inside the Host's Job object and is
 * terminated together with the Host; it exists only so launching still works.
 */
export interface LaunchOptions extends ProcessOptions {
  readonly cwd: string
  readonly detached: true
  readonly windowsHide: false
}

/** What one spawn of the WMI launch helper receives: a hidden helper whose exit code carries the result. */
export interface LaunchHelperOptions extends ProcessOptions {
  readonly cwd: string
  readonly stdio: 'ignore'
  readonly windowsHide: true
}

/** What one `spawn` call for opening the config folder receives. */
export interface OpenConfigOptions extends ProcessOptions {
  readonly cwd: string
  readonly detached: false
  readonly windowsHide: true
}

/**
 * The spawn function the platform implementations call. Injectable so tests
 * can inspect the exact command, argv, and options without starting a process.
 */
export type SpawnFn = (command: string, args: readonly string[], options: ProcessOptions) => unknown

/** What one icon extraction spawn receives: a constant helper command, an environment, no shell. */
export interface IconSpawnOptions {
  readonly env: NodeJS.ProcessEnv
  readonly stdio: 'ignore'
  readonly windowsHide: true
}

/**
 * The child-process surface one icon extraction waits on. Only the exit code and
 * the startup error matter: the icon itself is written to a file whose path
 * travels in the environment, never on the command line.
 */
export interface IconProcess {
  once(event: 'exit', listener: (code: number | null) => void): unknown
  once(event: 'error', listener: (error: Error) => void): unknown
}

/** The spawn function icon extraction calls; injectable so tests supply a fake. */
export type IconSpawnFn = (command: string, args: readonly string[], options: IconSpawnOptions) => IconProcess

/**
 * One program icon as the platform seam returns it (R03.11): the image bytes
 * and the media type they must be served with. Nothing outside the extractor
 * may assume PNG, because macOS and Linux extractors answer other formats.
 */
export interface ProgramIcon {
  /** Raw image bytes. */
  readonly bytes: Uint8Array
  /** Media type matching the extracted image, such as `image/png`. */
  readonly mediaType: string
}

/** The platform surface the Host depends on. */
export interface Platform {
  /** Which implementation answered; `unsupported` still answers path checks. */
  readonly kind: 'windows' | 'darwin' | 'linux' | 'unsupported'
  /** Whether `path` is absolute under this platform's rules. */
  isAbsolute(path: string): boolean
  /** Whether `path` names an existing directory. */
  isDirectory(path: string): boolean
  /** Whether `path` names an existing file. */
  isFile(path: string): boolean
  /**
   * Whether `path` exists at all, whatever its type. Validation asks this
   * separately from `isLaunchable` so a missing path and an existing path this
   * platform cannot launch get different reasons (R03.3).
   */
  exists(path: string): boolean
  /**
   * Whether this platform can start `path` (R03.2): an existing regular file on
   * Windows, that or an existing `.app` directory on macOS, and on Linux an
   * existing regular file with the executable bit or a `.desktop` entry that
   * locates one (R03.7).
   */
  isLaunchable(path: string): boolean
  /**
   * Start one opener that survives the Host exiting (R02.12), settling once it
   * exists.
   * @param exe - configured executable path.
   * @param argv - argument array built from the configured args.
   * @param cwd - workspace directory; also the process working directory.
   */
  launch(exe: string, argv: readonly string[], cwd: string): Promise<void>
  /**
   * Read one launchable target's own icon together with its media type
   * (R01.12, R03.11). An unsupported platform, a target with no icon, or an
   * extraction failure answers `null`; the icon chain then falls back to the
   * generic glyph instead of failing a route.
   * @param launchable - configured launchable target path.
   */
  extractProgramIcon(launchable: string): Promise<ProgramIcon | null>
  /**
   * Open one absolute directory in the platform's file manager (R01.24).
   * The path is passed as data, never concatenated into a command.
   * @param directory - absolute directory holding `settings.json`.
   */
  openConfig(directory: string): Promise<void>
}

/** Refusal raised by a platform with no implementation for the requested action. */
export class PlatformUnsupportedError extends Error {
  /** Stable code the routes map to their `unsupported` response. */
  readonly code = 'unsupported'

  /**
   * @param message - human-readable reason naming the unsupported platform.
   */
  constructor(message: string) {
    super(message)
    this.name = 'PlatformUnsupportedError'
  }
}
