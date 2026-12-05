import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '../src/host'
import type { ConfigDocument, Entries, Opener } from '../src/shared/config'
import { createFakePlatform, createHostContext, request, routeAt } from './support/host'

const ORDER_ROUTE = '/dsh-openers/order'

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-order-'))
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

const TERMINAL: Opener = {
  id: 'terminal',
  name: 'Terminal',
  exe: 'C:\\apps\\Terminal.exe',
  args: [],
  icon: null,
  enabled: true,
}

const FILES = [FORK.exe, VSCODE.exe, TERMINAL.exe]

function documentWith(revision = 3, openers: readonly Opener[] = [FORK, VSCODE, TERMINAL]): ConfigDocument {
  return { version: 1, revision, openers, entries: ENTRIES }
}

function writeSettings(configPath: string, value: unknown): void {
  writeFileSync(configPath, typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function mountOrder(configPath: string) {
  const host = createHostContext()
  const { platform } = createFakePlatform({ files: FILES })
  mount(host.ctx, { configPath, platform })
  return host
}

function put(body: unknown) {
  return {
    method: 'PUT',
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }
}

describe('PUT /dsh-openers/order (R01.2, R01.16)', () => {
  it('reorders the openers to the requested order and answers the new view', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const { routes } = mountOrder(configPath)

    const { response, body } = await request(
      routeAt(routes, ORDER_ROUTE),
      put({ revision: 3, ids: ['terminal', 'fork', 'vscode'] }),
    )

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('application/json; charset=utf-8')
    expect(response.headers['cache-control']).toBe('no-store')
    const view = JSON.parse(body()) as { revision: number; openers: readonly { id: string }[]; entries: Entries }
    expect(view.revision).toBe(4)
    expect(view.openers.map((opener) => opener.id)).toEqual(['terminal', 'fork', 'vscode'])
    expect(view.entries).toEqual(ENTRIES)
    const persisted = JSON.parse(readFileSync(configPath, 'utf8')) as {
      revision: number
      openers: readonly Opener[]
      entries: Entries
    }
    expect(persisted.revision).toBe(4)
    expect(persisted.openers.map((opener) => opener.id)).toEqual(['terminal', 'fork', 'vscode'])
    expect(persisted.entries).toEqual(ENTRIES)
  })

  it.each([
    ['a missing id', ['fork', 'vscode'], 'exactly 3'],
    ['an extra id', ['fork', 'vscode', 'terminal', 'ghost'], 'exactly 3'],
    ['a duplicate id', ['fork', 'fork', 'vscode'], 'repeats'],
    ['an unknown id', ['fork', 'vscode', 'ghost'], 'no opener with id'],
    ['a non-string id', ['fork', 'vscode', 42], 'array of strings'],
    ['a non-array ids field', 'fork,vscode,terminal', 'array of strings'],
  ])('rejects %s with 400 invalid-order and writes nothing', async (_case, ids, messagePart) => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const before = readFileSync(configPath, 'utf8')
    const { routes } = mountOrder(configPath)

    const { response, body } = await request(routeAt(routes, ORDER_ROUTE), put({ revision: 3, ids }))

    expect(response.statusCode).toBe(400)
    const error = JSON.parse(body()) as { code: string; message: string }
    expect(error.code).toBe('invalid-order')
    expect(error.message).toContain(messagePart)
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('answers 409 with the stored revision and writes nothing when the body revision is stale', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith(3))
    const before = readFileSync(configPath, 'utf8')
    const { routes } = mountOrder(configPath)

    const { response, body } = await request(
      routeAt(routes, ORDER_ROUTE),
      put({ revision: 2, ids: ['terminal', 'fork', 'vscode'] }),
    )

    expect(response.statusCode).toBe(409)
    expect(JSON.parse(body())).toEqual({
      code: 'revision-conflict',
      message: expect.any(String),
      details: { revision: 3 },
    })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('rejects a body without an integer revision and a method other than PUT', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const before = readFileSync(configPath, 'utf8')
    const { routes } = mountOrder(configPath)
    const route = routeAt(routes, ORDER_ROUTE)

    const missingRevision = await request(route, put({ ids: ['fork', 'vscode', 'terminal'] }))
    expect(missingRevision.response.statusCode).toBe(400)
    expect(JSON.parse(missingRevision.body())).toMatchObject({ code: 'invalid-body' })

    const wrongMethod = await request(route, { method: 'POST' })
    expect(wrongMethod.response.statusCode).toBe(405)
    expect(wrongMethod.response.headers.allow).toBe('PUT')
    expect(JSON.parse(wrongMethod.body())).toMatchObject({ code: 'method-not-allowed' })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('answers the fence status before touching the order', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const before = readFileSync(configPath, 'utf8')
    const host = createHostContext(401)
    const { platform } = createFakePlatform({ files: FILES })
    mount(host.ctx, { configPath, platform })

    const { response } = await request(
      routeAt(host.routes, ORDER_ROUTE),
      put({ revision: 3, ids: ['terminal', 'fork', 'vscode'] }),
    )

    expect(response.statusCode).toBe(401)
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('registers and disposes the order route with the other routes', () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    const { routes, disposeAll } = mountOrder(configPath)

    expect(routes.map((route) => route.path)).toEqual(expect.arrayContaining([ORDER_ROUTE]))

    disposeAll()
    expect(routes).toHaveLength(0)
  })
})
