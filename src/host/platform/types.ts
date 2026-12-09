/**
 * The platform seam (R01.20). Launching, opening the config folder, icon
 * extraction, and path validation sit behind this interface so the config
 * model, the routes, and the UI never carry a Windows-only assumption; v1 ships
 * the Windows implementation only.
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

/** The platform surface the Host depends on. */
export interface Platform {
  /** Which implementation answered; `unsupported` still answers path checks. */
  readonly kind: 'windows' | 'unsupported'
  /** Whether `path` is absolute under this platform's rules. */
  isAbsolute(path: string): boolean
  /** Whether `path` names an existing directory. */
  isDirectory(path: string): boolean
  /** Whether `path` names an existing file. */
  isFile(path: string): boolean
  /**
   * Start one opener that survives the Host exiting (R02.12), settling once it
   * exists.
   * @param exe - configured executable path.
   * @param argv - argument array built from the configured args.
   * @param cwd - workspace directory; also the process working directory.
   */
  launch(exe: string, argv: readonly string[], cwd: string): Promise<void>
  /**
   * Read one executable's embedded icon as PNG bytes (R01.12). An unsupported
   * platform, a missing file, or an extraction failure answers `null`; the icon
   * chain then falls back to the generic glyph instead of failing a route.
   * @param exe - configured executable path.
   */
  extractExeIcon(exe: string): Promise<Uint8Array | null>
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
