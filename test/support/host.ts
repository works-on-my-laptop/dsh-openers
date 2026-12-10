/**
 * Fake Host context and request/response plumbing shared by the Host route
 * tests. Everything here is offline: no listener, no socket, no real spawn.
 */
import type { Platform, ProgramIcon } from '../../src/host/platform'

export interface FakeResponse {
  statusCode: number
  headers: Record<string, string | number | readonly string[]>
  setHeader(name: string, value: string | number | readonly string[]): void
  end(body?: string | Uint8Array): void
}

/** Build one response owner and readers for what the handler wrote. */
export function createResponse(): { response: FakeResponse; body: () => string; bytes: () => Uint8Array } {
  let payload: string | Uint8Array = ''
  const response: FakeResponse = {
    statusCode: 0,
    headers: {},
    setHeader(name, value) {
      response.headers[name.toLowerCase()] = value
    },
    end(chunk) {
      payload = chunk ?? ''
    },
  }
  return {
    response,
    body: () => (typeof payload === 'string' ? payload : Buffer.from(payload).toString('utf8')),
    bytes: () => (typeof payload === 'string' ? Buffer.from(payload, 'utf8') : new Uint8Array(payload)),
  }
}

/** Build a Host context that records routes and lets tests dispose every effect. */
export function createHostContext(rejection?: 401 | 403) {
  const routes: DshHost.Route[] = []
  const effects: (() => void)[] = []
  const ctx: DshHost.Context = {
    effect(execute) {
      const dispose = execute()
      effects.push(dispose)
      return dispose
    },
    webServer: {
      register(route) {
        routes.push(route)
        return () => {
          const index = routes.indexOf(route)
          if (index >= 0) routes.splice(index, 1)
        }
      },
    },
    connection: {
      requestRejection: () => rejection,
    },
  }
  return {
    ctx,
    routes,
    disposeAll() {
      while (effects.length > 0) effects.pop()?.()
    },
  }
}

export interface RequestInit {
  method: string
  headers?: Record<string, string | readonly string[]>
  body?: string
  /** Request target, including the path used to select a dynamic opener id. */
  url?: string
}

/** Find the one registered route for an exact path. */
export function routeAt(routes: readonly DshHost.Route[], path: string): DshHost.Route {
  const route = routes.find((candidate) => candidate.path === path)
  if (route === undefined) throw new Error(`route not registered: ${path}`)
  return route
}

/** Run one route handler against a fake request/response pair. */
export async function request(route: DshHost.Route, init: RequestInit) {
  const { response, body, bytes } = createResponse()
  const requestBody = init.body
  const req: DshHostRequest = {
    method: init.method,
    headers: init.headers ?? {},
    ...(init.url === undefined ? {} : { url: init.url }),
    async *[Symbol.asyncIterator]() {
      if (requestBody !== undefined) yield Buffer.from(requestBody, 'utf8')
    },
  }
  await route.handler(req, response)
  return { response, body: () => body(), bytes: () => bytes() }
}

/**
 * The rules a fake platform judges paths by: those of the platform it claims to
 * be. Tests pick the rules their fixtures were written for instead of letting the
 * OS running the suite decide.
 */
export type PathSemantics = 'windows' | 'posix'

/** A drive letter followed by either path separator, the one Windows absolute form that has no prefix. */
const WINDOWS_DRIVE_PATHS = /^[A-Za-z]:[\\/]/

/**
 * Judge one path with Windows rules, as `node:path.win32.isAbsolute` does: a
 * rooted path (leading `\` or `/`, which covers UNC shares and device paths) or a
 * drive letter followed by a separator. Nothing relative, and a bare `C:` is
 * drive-relative, not absolute.
 * @param path - path to judge.
 * @returns whether Windows calls it absolute.
 */
function isWindowsAbsolute(path: string): boolean {
  if (path.startsWith('\\') || path.startsWith('/')) return true
  return WINDOWS_DRIVE_PATHS.test(path)
}

/**
 * Judge one path with POSIX rules: only a leading `/` is absolute.
 * @param path - path to judge.
 * @returns whether POSIX calls it absolute.
 */
function isPosixAbsolute(path: string): boolean {
  return path.startsWith('/')
}

/** One launch the fake platform observed. */
export interface LaunchCall {
  exe: string
  argv: readonly string[]
  cwd: string
}

export interface FakePlatformOptions {
  /**
   * Path rules `isAbsolute` applies. Defaults to `windows`, because the fake
   * answers as a Windows Host and every existing fixture is `C:\`-shaped; a test
   * whose fixture belongs to another platform selects `posix` instead.
   */
  pathSemantics?: PathSemantics
  /** Which `Platform.kind` the fake claims; defaults to `windows`. */
  kind?: Platform['kind']
  /** Absolute paths that count as existing files. */
  files?: Iterable<string>
  /** Absolute paths that count as existing directories. */
  directories?: Iterable<string>
  /**
   * Paths that exist and can be launched in addition to `files`; a macOS `.app`
   * directory is the case the route tests need.
   */
  launchable?: Iterable<string>
  /**
   * Paths that exist but cannot be launched here, such as another platform's
   * executable. Overrides the default "every existing file is launchable" rule.
   */
  notLaunchable?: Iterable<string>
  /** Replace the default recording launcher, e.g. to reject. */
  launch?: (exe: string, argv: readonly string[], cwd: string) => Promise<void>
  /**
   * Replace the program icon extractor: answer PNG bytes with `image/png`, SVG
   * bytes with `image/svg+xml`, or `null` for "this target has no icon".
   */
  extractProgramIcon?: (launchable: string) => Promise<ProgramIcon | null>
  /** Replace the default recording open-config action, e.g. to reject. */
  openConfig?: (directory: string) => Promise<void>
}

/** Build a fake platform that records launches, icon extractions, and open-config actions instead of spawning. */
export function createFakePlatform(options: FakePlatformOptions = {}): {
  platform: Platform
  launches: LaunchCall[]
  iconExtractions: string[]
  openConfigs: string[]
} {
  const files = new Set(options.files ?? [])
  const directories = new Set(options.directories ?? [])
  const launchable = new Set(options.launchable ?? [])
  const notLaunchable = new Set(options.notLaunchable ?? [])
  const launches: LaunchCall[] = []
  const iconExtractions: string[] = []
  const openConfigs: string[] = []
  const platform: Platform = {
    kind: options.kind ?? 'windows',
    isAbsolute: options.pathSemantics === 'posix' ? isPosixAbsolute : isWindowsAbsolute,
    isDirectory: (path) => directories.has(path),
    isFile: (path) => files.has(path),
    exists: (path) => files.has(path) || directories.has(path) || launchable.has(path) || notLaunchable.has(path),
    isLaunchable: (path) => !notLaunchable.has(path) && (files.has(path) || launchable.has(path)),
    launch:
      options.launch ??
      (async (exe, argv, cwd) => {
        launches.push({ exe, argv, cwd })
      }),
    extractProgramIcon: async (launchable) => {
      iconExtractions.push(launchable)
      return options.extractProgramIcon === undefined ? null : options.extractProgramIcon(launchable)
    },
    openConfig:
      options.openConfig ??
      (async (directory) => {
        openConfigs.push(directory)
      }),
  }
  return { platform, launches, iconExtractions, openConfigs }
}
