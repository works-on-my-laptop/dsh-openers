/**
 * Fake Host context and request/response plumbing shared by the Host route
 * tests. Everything here is offline: no listener, no socket, no real spawn.
 */
import { isAbsolute } from 'node:path'
import type { Platform } from '../../src/host/platform'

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

/** One launch the fake platform observed. */
export interface LaunchCall {
  exe: string
  argv: readonly string[]
  cwd: string
}

export interface FakePlatformOptions {
  /** Absolute paths that count as existing files. */
  files?: Iterable<string>
  /** Absolute paths that count as existing directories. */
  directories?: Iterable<string>
  /** Replace the default recording launcher, e.g. to reject. */
  launch?: (exe: string, argv: readonly string[], cwd: string) => Promise<void>
  /** Replace the default exe icon extractor, e.g. to answer PNG bytes or fail. */
  extractExeIcon?: (exe: string) => Promise<Uint8Array | null>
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
  const launches: LaunchCall[] = []
  const iconExtractions: string[] = []
  const openConfigs: string[] = []
  const platform: Platform = {
    kind: 'windows',
    isAbsolute: (path) => isAbsolute(path),
    isDirectory: (path) => directories.has(path),
    isFile: (path) => files.has(path),
    launch:
      options.launch ??
      (async (exe, argv, cwd) => {
        launches.push({ exe, argv, cwd })
      }),
    extractExeIcon: async (exe) => {
      iconExtractions.push(exe)
      return options.extractExeIcon === undefined ? null : options.extractExeIcon(exe)
    },
    openConfig:
      options.openConfig ??
      (async (directory) => {
        openConfigs.push(directory)
      }),
  }
  return { platform, launches, iconExtractions, openConfigs }
}
