import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '../src/host'
import { PlatformUnsupportedError } from '../src/host/platform'
import type { ConfigDocument, Entries, Opener } from '../src/shared/config'
import { createFakePlatform, createHostContext, request, routeAt } from './support/host'

const OPEN_ROUTE = '/dsh-openers/open'
const DIRECTORY = 'C:\\workspace\\demo'

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-open-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop()
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  }
})

const ENTRIES: Entries = {
  headerButton: 'flat',
  heroButton: 'flat',
  sessionHeader: 'menu',
  workspaceRow: 'menu',
}

const VSCODE: Opener = {
  id: 'vscode',
  name: 'VS Code',
  exe: 'C:\\apps\\Code.exe',
  args: ['{path}', '--reuse-window'],
  icon: null,
  enabled: true,
}

const DISABLED: Opener = {
  id: 'fork',
  name: 'Fork',
  exe: 'C:\\apps\\Fork.exe',
  args: [],
  icon: null,
  enabled: false,
}

const MISSING: Opener = {
  id: 'missing',
  name: 'Missing',
  exe: 'C:\\apps\\Missing.exe',
  args: [],
  icon: null,
  enabled: true,
}

const NOTEPAD: Opener = {
  id: 'notepad',
  name: 'Notepad',
  exe: 'C:\\Windows\\notepad.exe',
  args: ['--flag'],
  icon: null,
  enabled: true,
}

function documentWith(openers: readonly Opener[]): ConfigDocument {
  return { version: 1, revision: 4, openers, entries: ENTRIES }
}

function writeSettings(configPath: string, value: unknown): void {
  writeFileSync(configPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function mountOpen(options: {
  openers?: readonly Opener[]
  files?: readonly string[]
  directories?: readonly string[]
  launch?: (exe: string, argv: readonly string[], cwd: string) => Promise<void>
}) {
  const directory = temporaryDirectory()
  const configPath = join(directory, 'settings.json')
  writeSettings(configPath, documentWith(options.openers ?? [VSCODE, DISABLED, MISSING]))
  const host = createHostContext()
  const { platform, launches } = createFakePlatform({
    files: options.files ?? ['C:\\apps\\Code.exe', 'C:\\Windows\\notepad.exe'],
    directories: options.directories ?? [DIRECTORY],
    launch: options.launch,
  })
  mount(host.ctx, { configPath, platform })
  return { routes: host.routes, launches, configPath }
}

function post(body: unknown, contentType = 'application/json; charset=utf-8') {
  return {
    method: 'POST',
    headers: { 'content-type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }
}

describe('POST /dsh-openers/open (R01.13)', () => {
  it('launches the configured exe with the exact argv and workspace cwd', async () => {
    const { routes, launches } = mountOpen({})

    const { response, body } = await request(routeAt(routes, OPEN_ROUTE), post({ openerId: 'vscode', path: DIRECTORY }))

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('application/json; charset=utf-8')
    expect(response.headers['cache-control']).toBe('no-store')
    expect(JSON.parse(body())).toEqual({ opened: true })
    expect(launches).toEqual([{ exe: 'C:\\apps\\Code.exe', argv: [DIRECTORY, '--reuse-window'], cwd: DIRECTORY }])
  })

  it('appends the directory when no argument carries {path}', async () => {
    const { routes, launches } = mountOpen({ openers: [NOTEPAD] })

    const { response } = await request(routeAt(routes, OPEN_ROUTE), post({ openerId: 'notepad', path: DIRECTORY }))

    expect(response.statusCode).toBe(200)
    expect(launches).toEqual([{ exe: 'C:\\Windows\\notepad.exe', argv: ['--flag', DIRECTORY], cwd: DIRECTORY }])
  })

  it.each([401, 403] as const)('answers %i from the trust fence before method or body checks', async (status) => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith([VSCODE]))
    const host = createHostContext(status)
    const { platform, launches } = createFakePlatform({ files: ['C:\\apps\\Code.exe'], directories: [DIRECTORY] })
    mount(host.ctx, { configPath, platform })

    const { response, body } = await request(routeAt(host.routes, OPEN_ROUTE), {
      method: 'GET',
      headers: { 'content-type': 'text/plain' },
    })

    expect(response.statusCode).toBe(status)
    expect(JSON.parse(body())).toMatchObject({ code: status === 401 ? 'unauthorized' : 'forbidden' })
    expect(launches).toHaveLength(0)
  })

  it('rejects a method other than POST with an allow header', async () => {
    const { routes, launches } = mountOpen({})

    const { response } = await request(routeAt(routes, OPEN_ROUTE), { method: 'GET' })

    expect(response.statusCode).toBe(405)
    expect(response.headers.allow).toBe('POST')
    expect(launches).toHaveLength(0)
  })

  it('rejects a non-JSON content type', async () => {
    const { routes, launches } = mountOpen({})

    const { response, body } = await request(
      routeAt(routes, OPEN_ROUTE),
      post({ openerId: 'vscode', path: DIRECTORY }, 'text/plain'),
    )

    expect(response.statusCode).toBe(415)
    expect(JSON.parse(body())).toMatchObject({ code: 'unsupported-media-type' })
    expect(launches).toHaveLength(0)
  })

  it('rejects a body larger than 256 KiB', async () => {
    const { routes, launches } = mountOpen({})
    const oversized = `{"openerId":"vscode","path":"${'a'.repeat(256 * 1024)}"}`

    const { response, body } = await request(routeAt(routes, OPEN_ROUTE), post(oversized))

    expect(response.statusCode).toBe(413)
    expect(JSON.parse(body())).toMatchObject({ code: 'payload-too-large' })
    expect(launches).toHaveLength(0)
  })

  it('rejects malformed JSON', async () => {
    const { routes, launches } = mountOpen({})

    const { response, body } = await request(routeAt(routes, OPEN_ROUTE), post('{ "openerId": '))

    expect(response.statusCode).toBe(400)
    expect(JSON.parse(body())).toMatchObject({ code: 'invalid-body' })
    expect(launches).toHaveLength(0)
  })

  it('rejects a body carrying anything beyond openerId and path', async () => {
    const { routes, launches } = mountOpen({})

    const { response, body } = await request(
      routeAt(routes, OPEN_ROUTE),
      post({ openerId: 'vscode', path: DIRECTORY, exe: 'C:\\Windows\\malicious.exe' }),
    )

    expect(response.statusCode).toBe(400)
    expect(JSON.parse(body())).toMatchObject({ code: 'invalid-body' })
    expect(launches).toHaveLength(0)
  })

  it('rejects an unknown opener', async () => {
    const { routes, launches } = mountOpen({})

    const { response, body } = await request(
      routeAt(routes, OPEN_ROUTE),
      post({ openerId: 'unknown', path: DIRECTORY }),
    )

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'opener-not-found' })
    expect(launches).toHaveLength(0)
  })

  it('rejects a disabled opener', async () => {
    const { routes, launches } = mountOpen({})

    const { response, body } = await request(routeAt(routes, OPEN_ROUTE), post({ openerId: 'fork', path: DIRECTORY }))

    expect(response.statusCode).toBe(400)
    expect(JSON.parse(body())).toMatchObject({ code: 'opener-disabled' })
    expect(launches).toHaveLength(0)
  })

  it('rejects an opener whose executable is missing', async () => {
    const { routes, launches } = mountOpen({})

    const { response, body } = await request(
      routeAt(routes, OPEN_ROUTE),
      post({ openerId: 'missing', path: DIRECTORY }),
    )

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'opener-unavailable' })
    expect(launches).toHaveLength(0)
  })

  it('rejects a relative directory path', async () => {
    const { routes, launches } = mountOpen({})

    const { response, body } = await request(
      routeAt(routes, OPEN_ROUTE),
      post({ openerId: 'vscode', path: 'workspace\\demo' }),
    )

    expect(response.statusCode).toBe(400)
    expect(JSON.parse(body())).toMatchObject({ code: 'path-not-absolute' })
    expect(launches).toHaveLength(0)
  })

  it('rejects a directory that does not exist', async () => {
    const { routes, launches } = mountOpen({})

    const { response, body } = await request(
      routeAt(routes, OPEN_ROUTE),
      post({ openerId: 'vscode', path: 'C:\\workspace\\gone' }),
    )

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'path-not-found' })
    expect(launches).toHaveLength(0)
  })

  it('refuses to open from an invalid config document', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeFileSync(configPath, '{ not json', 'utf8')
    const host = createHostContext()
    const { platform, launches } = createFakePlatform({ files: ['C:\\apps\\Code.exe'], directories: [DIRECTORY] })
    mount(host.ctx, { configPath, platform })

    const { response, body } = await request(
      routeAt(host.routes, OPEN_ROUTE),
      post({ openerId: 'vscode', path: DIRECTORY }),
    )

    expect(response.statusCode).toBe(500)
    expect(JSON.parse(body())).toMatchObject({ code: 'config-invalid' })
    expect(launches).toHaveLength(0)
  })

  it('reports an unsupported platform instead of crashing', async () => {
    const { routes } = mountOpen({
      launch: async () => {
        throw new PlatformUnsupportedError('launching openers is not supported on darwin')
      },
    })

    const { response, body } = await request(routeAt(routes, OPEN_ROUTE), post({ openerId: 'vscode', path: DIRECTORY }))

    expect(response.statusCode).toBe(501)
    expect(JSON.parse(body())).toMatchObject({ code: 'unsupported', message: expect.stringContaining('darwin') })
  })

  it('reports a launch failure as launch-failed', async () => {
    const { routes } = mountOpen({
      launch: async () => {
        throw new Error('spawn ENOENT')
      },
    })

    const { response, body } = await request(routeAt(routes, OPEN_ROUTE), post({ openerId: 'vscode', path: DIRECTORY }))

    expect(response.statusCode).toBe(502)
    expect(JSON.parse(body())).toMatchObject({ code: 'launch-failed', message: expect.stringContaining('ENOENT') })
  })
})
