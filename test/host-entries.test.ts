import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '../src/host'
import type { ConfigFileSystem } from '../src/host/config-repository'
import type { ConfigDocument, Entries, Opener } from '../src/shared/config'
import { createFakePlatform, createHostContext, request, routeAt } from './support/host'

const ENTRIES_ROUTE = '/dsh-openers/entries'
const CONFIG_ROUTE = '/dsh-openers/config'

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-entries-'))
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

const NEW_ENTRIES: Entries = {
  headerButton: 'menu',
  heroButton: 'hidden',
  sessionHeader: 'flat',
  workspaceRow: 'flat',
}

const VSCODE: Opener = {
  id: 'vscode',
  name: 'VS Code',
  exe: 'C:\\apps\\Code.exe',
  args: ['{path}'],
  icon: null,
  enabled: true,
}

function documentWith(revision = 3): ConfigDocument {
  return { version: 1, revision, openers: [VSCODE], entries: ENTRIES }
}

function writeSettings(configPath: string, value: unknown): void {
  writeFileSync(configPath, typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function mountEntries(
  configPath: string,
  options: { files?: readonly string[]; fileSystem?: Partial<ConfigFileSystem> } = {},
) {
  const host = createHostContext()
  const { platform } = createFakePlatform({ files: options.files ?? ['C:\\apps\\Code.exe'] })
  mount(host.ctx, {
    configPath,
    platform,
    ...(options.fileSystem === undefined ? {} : { fileSystem: options.fileSystem }),
  })
  return host
}

function put(body: unknown, contentType = 'application/json; charset=utf-8') {
  return {
    method: 'PUT',
    headers: { 'content-type': contentType },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }
}

describe('PUT /dsh-openers/entries (R01.16)', () => {
  it('creates the first config file and answers the new view with revision + 1', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'plugins', 'dsh-openers', 'settings.json')
    const { routes } = mountEntries(configPath)

    const { response, body } = await request(routeAt(routes, ENTRIES_ROUTE), put({ revision: 0, entries: NEW_ENTRIES }))

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('application/json; charset=utf-8')
    expect(response.headers['cache-control']).toBe('no-store')
    expect(JSON.parse(body())).toEqual({
      revision: 1,
      configPath,
      platform: 'windows',
      entries: NEW_ENTRIES,
      openers: [],
    })
    expect(existsSync(configPath)).toBe(true)
    const persisted = JSON.parse(readFileSync(configPath, 'utf8')) as Record<string, unknown>
    expect(persisted).toEqual({ version: 1, revision: 1, openers: [], entries: NEW_ENTRIES })
  })

  it('keeps the openers, serves their availability, and answers exactly what GET reports', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const { routes } = mountEntries(configPath, { files: [] })

    const written = await request(routeAt(routes, ENTRIES_ROUTE), put({ revision: 3, entries: NEW_ENTRIES }))
    const read = await request(routeAt(routes, CONFIG_ROUTE), { method: 'GET' })

    expect(written.response.statusCode).toBe(200)
    expect(read.response.statusCode).toBe(200)
    const view = JSON.parse(written.body()) as { revision: number; openers: readonly unknown[] }
    expect(view.revision).toBe(4)
    expect(view.openers).toEqual([{ ...VSCODE, available: false }])
    expect(JSON.parse(read.body())).toEqual(JSON.parse(written.body()))
    expect(JSON.parse(readFileSync(configPath, 'utf8'))).toMatchObject({
      revision: 4,
      entries: NEW_ENTRIES,
      openers: [VSCODE],
    })
  })

  it('answers 409 with the stored revision and writes nothing when the body revision is stale', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith(3))
    const before = readFileSync(configPath, 'utf8')
    const { routes } = mountEntries(configPath)

    const { response, body } = await request(routeAt(routes, ENTRIES_ROUTE), put({ revision: 2, entries: NEW_ENTRIES }))

    expect(response.statusCode).toBe(409)
    expect(JSON.parse(body())).toEqual({
      code: 'revision-conflict',
      message: expect.any(String),
      details: { revision: 3 },
    })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('rejects a body revision that is stale even when the config file does not exist yet', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    const { routes } = mountEntries(configPath)

    const { response, body } = await request(routeAt(routes, ENTRIES_ROUTE), put({ revision: 5, entries: NEW_ENTRIES }))

    expect(response.statusCode).toBe(409)
    expect(JSON.parse(body())).toMatchObject({ code: 'revision-conflict', details: { revision: 0 } })
    expect(existsSync(configPath)).toBe(false)
  })

  it.each([
    ['a mode outside hidden/menu/flat', { ...ENTRIES, headerButton: 'popup' }],
    ['a missing entry key', { headerButton: 'flat', heroButton: 'flat', sessionHeader: 'menu' }],
    ['an unknown entry key', { ...ENTRIES, sessionRow: 'flat' }],
    ['a non-object entries value', 'flat'],
  ])('rejects %s with 400 and does not write', async (_case, entries) => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    const { routes } = mountEntries(configPath)

    const { response, body } = await request(routeAt(routes, ENTRIES_ROUTE), put({ revision: 0, entries }))

    expect(response.statusCode).toBe(400)
    expect(JSON.parse(body())).toMatchObject({ code: 'invalid-entries', message: expect.any(String) })
    expect(existsSync(configPath)).toBe(false)
  })

  it.each([
    ['a non-integer revision', { revision: 1.5, entries: NEW_ENTRIES }],
    ['a string revision', { revision: '0', entries: NEW_ENTRIES }],
    ['a missing revision', { entries: NEW_ENTRIES }],
    ['an extra top-level field', { revision: 0, entries: NEW_ENTRIES, force: true }],
  ])('rejects %s with 400', async (_case, body) => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    const { routes } = mountEntries(configPath)

    const { response } = await request(routeAt(routes, ENTRIES_ROUTE), put(body))

    expect(response.statusCode).toBe(400)
    expect(existsSync(configPath)).toBe(false)
  })

  it('rejects malformed JSON, a non-JSON content type, and an oversized body with the open route rules', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    const { routes } = mountEntries(configPath)
    const route = routeAt(routes, ENTRIES_ROUTE)

    const malformed = await request(route, put('{ "revision": 0, '))
    expect(malformed.response.statusCode).toBe(400)
    expect(JSON.parse(malformed.body())).toMatchObject({ code: 'invalid-body' })

    const plain = await request(route, put({ revision: 0, entries: NEW_ENTRIES }, 'text/plain'))
    expect(plain.response.statusCode).toBe(415)
    expect(JSON.parse(plain.body())).toMatchObject({ code: 'unsupported-media-type' })

    const oversized = await request(
      route,
      put(`{"revision":0,"entries":${JSON.stringify(NEW_ENTRIES)},"pad":"${'a'.repeat(256 * 1024)}"}`),
    )
    expect(oversized.response.statusCode).toBe(413)
    expect(JSON.parse(oversized.body())).toMatchObject({ code: 'payload-too-large' })

    expect(existsSync(configPath)).toBe(false)
  })

  it('rejects a method other than PUT with an allow header', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    const { routes } = mountEntries(configPath)

    const { response, body } = await request(routeAt(routes, ENTRIES_ROUTE), { method: 'GET' })

    expect(response.statusCode).toBe(405)
    expect(response.headers.allow).toBe('PUT')
    expect(JSON.parse(body())).toMatchObject({ code: 'method-not-allowed' })
  })

  it.each([401, 403] as const)('answers %i from the trust fence before touching the config', async (status) => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const before = readFileSync(configPath, 'utf8')
    const host = createHostContext(status)
    const { platform } = createFakePlatform({})
    mount(host.ctx, { configPath, platform })

    const { response } = await request(routeAt(host.routes, ENTRIES_ROUTE), put({ revision: 3, entries: NEW_ENTRIES }))

    expect(response.statusCode).toBe(status)
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('returns the read failure and leaves an invalid document untouched', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeFileSync(configPath, '{ not json', 'utf8')
    const before = readFileSync(configPath, 'utf8')
    const { routes } = mountEntries(configPath)

    const written = await request(routeAt(routes, ENTRIES_ROUTE), put({ revision: 0, entries: NEW_ENTRIES }))
    const read = await request(routeAt(routes, CONFIG_ROUTE), { method: 'GET' })

    expect(written.response.statusCode).toBe(500)
    expect(JSON.parse(written.body())).toMatchObject({ code: 'config-invalid', details: { configPath } })
    expect(JSON.parse(read.body())).toMatchObject({ code: 'config-invalid' })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('refuses to overwrite a document with an unsupported version', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, { ...documentWith(), version: 2 })
    const before = readFileSync(configPath, 'utf8')
    const { routes } = mountEntries(configPath)

    const { response, body } = await request(routeAt(routes, ENTRIES_ROUTE), put({ revision: 3, entries: NEW_ENTRIES }))

    expect(response.statusCode).toBe(500)
    expect(JSON.parse(body())).toMatchObject({ code: 'config-version-unsupported' })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('reports a failed replace and keeps the previous bytes', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const before = readFileSync(configPath, 'utf8')
    const { routes } = mountEntries(configPath, {
      fileSystem: {
        rename: () => {
          throw new Error('EPERM: replace refused')
        },
      },
    })

    const { response, body } = await request(routeAt(routes, ENTRIES_ROUTE), put({ revision: 3, entries: NEW_ENTRIES }))

    expect(response.statusCode).toBe(500)
    expect(JSON.parse(body())).toMatchObject({ code: 'config-write-failed' })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('registers and disposes the entries route with the other routes', () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    const { routes, disposeAll } = mountEntries(configPath)
    expect(routes.map((route) => route.path).sort()).toEqual([
      CONFIG_ROUTE,
      ENTRIES_ROUTE,
      '/dsh-openers/icon',
      '/dsh-openers/icon-preview',
      '/dsh-openers/open',
      '/dsh-openers/open-config',
      '/dsh-openers/openers',
      '/dsh-openers/order',
    ])

    disposeAll()
    expect(routes).toHaveLength(0)
  })
})
