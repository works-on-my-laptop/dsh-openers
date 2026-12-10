import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { apply, ICON_PREVIEW_ROUTE, mount } from '../src/host'
import { createPlatform } from '../src/host/platform'
import type { ConfigDocument, Entries, Opener } from '../src/shared/config'
import { createFakePlatform, createHostContext, request, routeAt } from './support/host'

const CONFIG_ROUTE = '/dsh-openers/config'

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-host-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  vi.unstubAllEnvs()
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
  args: ['{path}'],
  icon: null,
  enabled: true,
}

const FORK: Opener = {
  id: 'fork',
  name: 'Fork',
  exe: 'C:\\apps\\Fork.exe',
  args: [],
  icon: null,
  enabled: true,
}

function documentWith(openers: readonly Opener[], revision = 3, version = 1): ConfigDocument {
  return { version, revision, openers, entries: ENTRIES }
}

function writeSettings(configPath: string, value: unknown): void {
  writeFileSync(configPath, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function mountWithConfig(configPath: string, availableFiles: readonly string[] = []) {
  const host = createHostContext()
  const { platform } = createFakePlatform({ files: availableFiles })
  mount(host.ctx, { configPath, platform })
  return { ...host, platform }
}

describe('GET /dsh-openers/config', () => {
  it('wires the real Host dependencies: missing config reads as the empty default view', async () => {
    const home = temporaryDirectory()
    vi.stubEnv('DSH_HOME', home)
    const { ctx, routes } = createHostContext()
    apply(ctx)

    expect(routes.map((route) => route.path).sort()).toEqual([
      CONFIG_ROUTE,
      '/dsh-openers/entries',
      '/dsh-openers/icon',
      ICON_PREVIEW_ROUTE,
      '/dsh-openers/open',
      '/dsh-openers/open-config',
      '/dsh-openers/openers',
      '/dsh-openers/order',
    ])
    const configRoute = routeAt(routes, CONFIG_ROUTE)
    expect(configRoute.kind).toBe('exact')

    const { response, body } = await request(configRoute, { method: 'GET' })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('application/json; charset=utf-8')
    expect(response.headers['cache-control']).toBe('no-store')
    // This test mounts the real dependencies, so the reported platform is the one
    // the suite is running on — never a hard-coded "windows".
    expect(JSON.parse(body())).toEqual({
      revision: 0,
      configPath: join(home, 'plugins', 'dsh-openers', 'settings.json'),
      platform: createPlatform().kind,
      entries: ENTRIES,
      openers: [],
    })
  })

  it('falls back to ~/.dsh when DSH_HOME is unset', async () => {
    // Stub the home directory too: the real ~/.dsh config is user data, so this
    // test must not depend on whether the machine has one.
    const home = temporaryDirectory()
    vi.stubEnv('DSH_HOME', '')
    vi.stubEnv('USERPROFILE', home)
    vi.stubEnv('HOME', home)
    const { ctx, routes } = createHostContext()
    apply(ctx)

    const { body } = await request(routeAt(routes, CONFIG_ROUTE), { method: 'GET' })
    const view = JSON.parse(body()) as { configPath: string }

    expect(view.configPath).toContain(join('.dsh', 'plugins', 'dsh-openers', 'settings.json'))
  })

  it('serves the persisted document and marks availability per opener', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith([VSCODE, FORK], 5))
    const { routes } = mountWithConfig(configPath, ['C:\\apps\\Code.exe'])

    const { response, body } = await request(routeAt(routes, CONFIG_ROUTE), { method: 'GET' })
    const view = JSON.parse(body()) as ConfigDocument & {
      configPath: string
      openers: readonly (Opener & { available: boolean })[]
    }

    expect(response.statusCode).toBe(200)
    expect(view.revision).toBe(5)
    expect(view.configPath).toBe(configPath)
    expect(view.entries).toEqual(ENTRIES)
    expect(view.openers).toEqual([
      { ...VSCODE, available: true },
      { ...FORK, available: false },
    ])
  })

  it('reads a stored .exe icon without rejecting it (R02.11)', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    const iconExe = 'C:\\icons\\tool.exe'
    writeSettings(configPath, documentWith([{ ...VSCODE, icon: iconExe }]))
    const { routes } = mountWithConfig(configPath, [VSCODE.exe])

    const { response, body } = await request(routeAt(routes, CONFIG_ROUTE), { method: 'GET' })

    expect(response.statusCode).toBe(200)
    const view = JSON.parse(body()) as { openers: readonly Opener[] }
    expect(view.openers[0]?.icon).toBe(iconExe)
  })

  it('reports an empty file as a structured config-invalid failure', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeFileSync(configPath, '', 'utf8')
    const { routes } = mountWithConfig(configPath)

    const { response, body } = await request(routeAt(routes, CONFIG_ROUTE), { method: 'GET' })

    expect(response.statusCode).toBe(500)
    expect(response.headers['cache-control']).toBe('no-store')
    expect(JSON.parse(body())).toMatchObject({ code: 'config-invalid', message: expect.any(String) })
  })

  it('reports unparseable JSON as config-invalid instead of crashing', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeFileSync(configPath, '{ "version": 1, ', 'utf8')
    const { routes } = mountWithConfig(configPath)

    const { response, body } = await request(routeAt(routes, CONFIG_ROUTE), { method: 'GET' })

    expect(response.statusCode).toBe(500)
    expect(JSON.parse(body())).toMatchObject({ code: 'config-invalid' })
  })

  it('reports an unsupported version separately', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith([], 0, 2))
    const { routes } = mountWithConfig(configPath)

    const { response, body } = await request(routeAt(routes, CONFIG_ROUTE), { method: 'GET' })

    expect(response.statusCode).toBe(500)
    expect(JSON.parse(body())).toMatchObject({ code: 'config-version-unsupported' })
  })

  it.each([401, 403] as const)('answers %i before reading the config when the trust fence rejects', async (status) => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith([VSCODE]))
    const host = createHostContext(status)
    const { platform } = createFakePlatform({ files: ['C:\\apps\\Code.exe'] })
    mount(host.ctx, { configPath, platform })

    const { response, body } = await request(routeAt(host.routes, CONFIG_ROUTE), { method: 'GET' })
    const error = JSON.parse(body()) as { code: string; message: string }

    expect(response.statusCode).toBe(status)
    expect(error.code).toBe(status === 401 ? 'unauthorized' : 'forbidden')
    expect(error.message).toEqual(expect.any(String))
  })

  it('rejects a non-GET method with an allow header', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    const { routes } = mountWithConfig(configPath)

    const { response, body } = await request(routeAt(routes, CONFIG_ROUTE), { method: 'POST' })

    expect(response.statusCode).toBe(405)
    expect(response.headers.allow).toBe('GET')
    expect(JSON.parse(body())).toMatchObject({ code: 'method-not-allowed' })
  })

  it('unregisters every route when the plugin effects are disposed', () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    const { routes, disposeAll } = mountWithConfig(configPath)
    expect(routes).toHaveLength(8)

    disposeAll()
    expect(routes).toHaveLength(0)
  })
})
