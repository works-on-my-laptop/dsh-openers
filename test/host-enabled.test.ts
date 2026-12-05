import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '../src/host'
import type { ConfigDocument, Entries, Opener } from '../src/shared/config'
import { createFakePlatform, createHostContext, request, routeAt } from './support/host'

const OPENERS_ROUTE = '/dsh-openers/openers'

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-enabled-'))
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

const FORK: Opener = {
  id: 'fork',
  name: 'Fork',
  exe: 'C:\\apps\\Fork.exe',
  args: [],
  icon: null,
  enabled: true,
}

const VSCODE: Opener = {
  id: 'vscode',
  name: 'VS Code',
  exe: 'C:\\apps\\Code.exe',
  args: ['{path}'],
  icon: null,
  enabled: true,
}

const FILES = [FORK.exe, VSCODE.exe]

function documentWith(revision = 3, openers: readonly Opener[] = [VSCODE, FORK]): ConfigDocument {
  return { version: 1, revision, openers, entries: ENTRIES }
}

function writeSettings(configPath: string, value: unknown): void {
  writeFileSync(configPath, typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function mountEnabled(configPath: string) {
  const host = createHostContext()
  const { platform } = createFakePlatform({ files: FILES })
  mount(host.ctx, { configPath, platform })
  return host
}

function enabledUrl(id: string): string {
  return `${OPENERS_ROUTE}/${encodeURIComponent(id)}/enabled`
}

function put(body: unknown, url: string) {
  return {
    method: 'PUT',
    url,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }
}

describe('PUT /dsh-openers/openers/:id/enabled (R01.6, R01.16)', () => {
  it('toggles only that opener and answers the full view with revision + 1', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const { routes } = mountEnabled(configPath)

    const { response, body } = await request(
      routeAt(routes, OPENERS_ROUTE),
      put({ revision: 3, enabled: false }, enabledUrl('vscode')),
    )

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('application/json; charset=utf-8')
    const view = JSON.parse(body()) as {
      revision: number
      openers: readonly { id: string; enabled: boolean }[]
      entries: Entries
    }
    expect(view.revision).toBe(4)
    expect(view.openers.map((opener) => [opener.id, opener.enabled])).toEqual([
      ['vscode', false],
      ['fork', true],
    ])
    expect(view.entries).toEqual(ENTRIES)
    const persisted = JSON.parse(readFileSync(configPath, 'utf8')) as {
      revision: number
      openers: readonly Opener[]
    }
    expect(persisted.revision).toBe(4)
    expect(persisted.openers.map((opener) => [opener.id, opener.enabled])).toEqual([
      ['vscode', false],
      ['fork', true],
    ])
  })

  it('keeps a disabled opener in the view so settings can re-enable it', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith(3, [VSCODE, { ...FORK, enabled: false }]))
    const { routes } = mountEnabled(configPath)

    const { response, body } = await request(
      routeAt(routes, OPENERS_ROUTE),
      put({ revision: 3, enabled: true }, enabledUrl('fork')),
    )

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(body())).toMatchObject({
      revision: 4,
      openers: [
        { id: 'vscode', enabled: true },
        { id: 'fork', enabled: true },
      ],
    })
  })

  it('answers 404 for an unknown id and writes nothing', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const before = readFileSync(configPath, 'utf8')
    const { routes } = mountEnabled(configPath)

    const { response, body } = await request(
      routeAt(routes, OPENERS_ROUTE),
      put({ revision: 3, enabled: false }, enabledUrl('missing')),
    )

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'opener-not-found', message: expect.any(String) })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it.each([
    ['a string enabled flag', { revision: 3, enabled: 'no' }],
    ['a missing enabled flag', { revision: 3 }],
    ['a non-integer revision', { revision: 1.5, enabled: true }],
  ])('rejects %s with 400 and writes nothing', async (_case, body) => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const before = readFileSync(configPath, 'utf8')
    const { routes } = mountEnabled(configPath)

    const { response } = await request(routeAt(routes, OPENERS_ROUTE), put(body, enabledUrl('vscode')))

    expect(response.statusCode).toBe(400)
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('answers 409 with the stored revision and writes nothing when the body revision is stale', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith(3))
    const before = readFileSync(configPath, 'utf8')
    const { routes } = mountEnabled(configPath)

    const { response, body } = await request(
      routeAt(routes, OPENERS_ROUTE),
      put({ revision: 2, enabled: false }, enabledUrl('vscode')),
    )

    expect(response.statusCode).toBe(409)
    expect(JSON.parse(body())).toEqual({
      code: 'revision-conflict',
      message: expect.any(String),
      details: { revision: 3 },
    })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('rejects a method other than PUT on the enabled route', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const { routes } = mountEnabled(configPath)

    const { response, body } = await request(routeAt(routes, OPENERS_ROUTE), {
      method: 'POST',
      url: enabledUrl('vscode'),
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })

    expect(response.statusCode).toBe(405)
    expect(response.headers.allow).toBe('PUT')
    expect(JSON.parse(body())).toMatchObject({ code: 'method-not-allowed' })
  })

  it('answers the fence status before touching the enabled flag', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const before = readFileSync(configPath, 'utf8')
    const host = createHostContext(403)
    const { platform } = createFakePlatform({ files: FILES })
    mount(host.ctx, { configPath, platform })

    const { response } = await request(
      routeAt(host.routes, OPENERS_ROUTE),
      put({ revision: 3, enabled: false }, enabledUrl('vscode')),
    )

    expect(response.statusCode).toBe(403)
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('registers the enabled route under the openers prefix and disposes it', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const { routes, disposeAll } = mountEnabled(configPath)

    expect(routeAt(routes, OPENERS_ROUTE).kind).toBe('prefix')

    disposeAll()
    expect(routes).toHaveLength(0)
  })
})
