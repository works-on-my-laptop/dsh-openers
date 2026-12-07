import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '../src/host'
import { unquotePath } from '../src/host/openers'
import type { ConfigDocument, Entries, Opener } from '../src/shared/config'
import { createFakePlatform, createHostContext, request, routeAt } from './support/host'

const OPENERS_ROUTE = '/dsh-openers/openers'

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-openers-'))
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

const CODE_EXE = 'C:\\apps\\Code.exe'
const TERMINAL_EXE = 'C:\\apps\\Terminal.exe'
const PNG_ICON = 'C:\\icons\\code.png'
const SVG_ICON = 'C:\\icons\\code.svg'
const TEXT_ICON = 'C:\\icons\\code.txt'
const MISSING_ICON = 'C:\\icons\\missing.png'

const FILES = [FORK.exe, CODE_EXE, TERMINAL_EXE, PNG_ICON, SVG_ICON, TEXT_ICON]

function documentWith(revision = 3, openers: readonly Opener[] = [FORK]): ConfigDocument {
  return { version: 1, revision, openers, entries: ENTRIES }
}

function writeSettings(configPath: string, value: unknown): void {
  writeFileSync(configPath, typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function mountOpeners(configPath: string) {
  const host = createHostContext()
  const { platform } = createFakePlatform({ files: FILES })
  mount(host.ctx, { configPath, platform })
  return host
}

function openerBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    revision: 3,
    name: 'VS Code',
    exe: CODE_EXE,
    args: ['{path}'],
    icon: null,
    enabled: true,
    ...overrides,
  }
}

function itemUrl(id: string): string {
  return `${OPENERS_ROUTE}/${encodeURIComponent(id)}`
}

function send(
  routes: readonly DshHost.Route[],
  method: 'POST' | 'PUT' | 'DELETE',
  body: unknown,
  options: { url?: string; contentType?: string } = {},
) {
  return request(routeAt(routes, OPENERS_ROUTE), {
    method,
    url: options.url ?? OPENERS_ROUTE,
    headers: { 'content-type': options.contentType ?? 'application/json; charset=utf-8' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('POST /dsh-openers/openers (R01.8, R01.9, R01.10, R01.16)', () => {
  it('creates an opener with a generated id and answers the opener and the new revision', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const { routes } = mountOpeners(configPath)

    const { response, body } = await send(routes, 'POST', openerBody())

    expect(response.statusCode).toBe(201)
    expect(response.headers['content-type']).toBe('application/json; charset=utf-8')
    expect(response.headers['cache-control']).toBe('no-store')
    expect(JSON.parse(body())).toEqual({
      opener: {
        id: 'vs-code',
        name: 'VS Code',
        exe: CODE_EXE,
        args: ['{path}'],
        icon: null,
        enabled: true,
        available: true,
      },
      revision: 4,
    })
    expect(JSON.parse(readFileSync(configPath, 'utf8'))).toEqual({
      version: 1,
      revision: 4,
      openers: [FORK, { id: 'vs-code', name: 'VS Code', exe: CODE_EXE, args: ['{path}'], icon: null, enabled: true }],
      entries: ENTRIES,
    })
  })

  it('creates the first config file and its directory on the first create', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'plugins', 'dsh-openers', 'settings.json')
    const { routes } = mountOpeners(configPath)

    const { response, body } = await send(routes, 'POST', openerBody({ revision: 0, icon: PNG_ICON }))

    expect(response.statusCode).toBe(201)
    expect(JSON.parse(body())).toMatchObject({ opener: { id: 'vs-code', icon: PNG_ICON }, revision: 1 })
    expect(existsSync(configPath)).toBe(true)
    expect(JSON.parse(readFileSync(configPath, 'utf8'))).toMatchObject({
      revision: 1,
      openers: [{ id: 'vs-code', icon: PNG_ICON }],
    })
  })

  it('accepts an empty icon string as no icon', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const { routes } = mountOpeners(configPath)

    const { response, body } = await send(routes, 'POST', openerBody({ icon: '   ' }))

    expect(response.statusCode).toBe(201)
    expect(JSON.parse(body())).toMatchObject({ opener: { icon: null } })
  })

  it('generates a lowercase ASCII slug and falls back to "opener", appending a suffix on collision', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const { routes } = mountOpeners(configPath)

    const first = await send(routes, 'POST', openerBody({ name: 'Visual Studio Code', args: [] }))
    const second = await send(routes, 'POST', openerBody({ revision: 4, name: '!!!', args: [] }))
    const third = await send(routes, 'POST', openerBody({ revision: 5, name: '???', args: [] }))

    expect(first.response.statusCode).toBe(201)
    expect(JSON.parse(first.body())).toMatchObject({ opener: { id: 'visual-studio-code' } })
    expect(JSON.parse(second.body())).toMatchObject({ opener: { id: 'opener' } })
    expect(JSON.parse(third.body())).toMatchObject({ opener: { id: 'opener-2' } })
  })

  it('adds a numeric suffix when two different names produce the same slug', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const { routes } = mountOpeners(configPath)

    const first = await send(routes, 'POST', openerBody({ name: 'Hello World' }))
    const second = await send(routes, 'POST', openerBody({ revision: 4, name: 'Hello, World!' }))

    expect(JSON.parse(first.body())).toMatchObject({ opener: { id: 'hello-world' } })
    expect(JSON.parse(second.body())).toMatchObject({ opener: { id: 'hello-world-2' } })
  })

  it('never lets two concurrent creates take the same name', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const { routes } = mountOpeners(configPath)

    const [first, second] = await Promise.all([
      send(routes, 'POST', openerBody({ name: 'Terminal', exe: TERMINAL_EXE, args: [] })),
      send(routes, 'POST', openerBody({ name: 'Terminal', exe: TERMINAL_EXE, args: [] })),
    ])

    expect([first.response.statusCode, second.response.statusCode].sort()).toEqual([201, 409])
    const persisted = JSON.parse(readFileSync(configPath, 'utf8')) as {
      revision: number
      openers: readonly Opener[]
    }
    expect(persisted.revision).toBe(4)
    expect(persisted.openers.filter((opener) => opener.name === 'Terminal')).toHaveLength(1)
  })
})

describe('PUT /dsh-openers/openers/:id (R01.9, R01.10, R01.16)', () => {
  it('edits an opener in place, keeps its id, and increments the revision', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const { routes } = mountOpeners(configPath)

    const { response, body } = await send(
      routes,
      'PUT',
      openerBody({
        revision: 3,
        name: 'Fork (beta)',
        exe: TERMINAL_EXE,
        args: ['--new-window', '{path}'],
        icon: SVG_ICON,
        enabled: false,
      }),
      { url: itemUrl('fork') },
    )

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(body())).toEqual({
      opener: {
        id: 'fork',
        name: 'Fork (beta)',
        exe: TERMINAL_EXE,
        args: ['--new-window', '{path}'],
        icon: SVG_ICON,
        enabled: false,
        available: true,
      },
      revision: 4,
    })
    expect(JSON.parse(readFileSync(configPath, 'utf8'))).toEqual({
      version: 1,
      revision: 4,
      openers: [
        {
          id: 'fork',
          name: 'Fork (beta)',
          exe: TERMINAL_EXE,
          args: ['--new-window', '{path}'],
          icon: SVG_ICON,
          enabled: false,
        },
      ],
      entries: ENTRIES,
    })
  })

  it('allows an edit that keeps its own name, compared case-insensitively', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const { routes } = mountOpeners(configPath)

    const { response } = await send(routes, 'PUT', openerBody({ name: 'fOrK' }), { url: itemUrl('fork') })

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(readFileSync(configPath, 'utf8'))).toMatchObject({
      revision: 4,
      openers: [{ id: 'fork', name: 'fOrK' }],
    })
  })

  it('answers 404 for an unknown id and writes nothing', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const before = readFileSync(configPath, 'utf8')
    const { routes } = mountOpeners(configPath)

    const { response, body } = await send(routes, 'PUT', openerBody(), { url: itemUrl('missing') })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'opener-not-found', message: expect.any(String) })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })
})

describe('DELETE /dsh-openers/openers/:id (R01.4, R01.16)', () => {
  it('removes the opener and answers the new revision', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const { routes } = mountOpeners(configPath)

    const { response, body } = await send(routes, 'DELETE', { revision: 3 }, { url: itemUrl('fork') })

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(body())).toEqual({ revision: 4 })
    expect(JSON.parse(readFileSync(configPath, 'utf8'))).toEqual({
      version: 1,
      revision: 4,
      openers: [],
      entries: ENTRIES,
    })
  })

  it('answers 404 for an unknown id and writes nothing', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const before = readFileSync(configPath, 'utf8')
    const { routes } = mountOpeners(configPath)

    const { response, body } = await send(routes, 'DELETE', { revision: 3 }, { url: itemUrl('missing') })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'opener-not-found' })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })
})

describe('opener validation (R01.10)', () => {
  it.each([
    ['an empty name', { name: '   ' }, { field: 'name', reason: 'empty' }],
    ['a non-string name', { name: 42 }, { field: 'name', reason: 'not-string' }],
    ['a duplicate name differing only in case', { name: 'FORK' }, { field: 'name', reason: 'duplicate' }],
    ['a relative executable', { exe: 'apps\\Code.exe' }, { field: 'exe', reason: 'not-absolute' }],
    ['a missing executable', { exe: 'C:\\apps\\Missing.exe' }, { field: 'exe', reason: 'not-found' }],
    ['a non-string executable', { exe: ['C:\\apps\\Code.exe'] }, { field: 'exe', reason: 'not-string' }],
    ['arguments with a non-string entry', { args: ['{path}', 42] }, { field: 'args', reason: 'not-string' }],
    ['arguments that are not an array', { args: '{path}' }, { field: 'args', reason: 'not-string' }],
    ['a relative icon path', { icon: 'icons\\code.png' }, { field: 'icon', reason: 'not-absolute' }],
    ['a missing icon file', { icon: MISSING_ICON }, { field: 'icon', reason: 'not-found' }],
    ['an unsupported icon extension', { icon: TEXT_ICON }, { field: 'icon', reason: 'unsupported-extension' }],
    ['an icon that is neither null nor text', { icon: 7 }, { field: 'icon', reason: 'not-string' }],
    ['a non-boolean enabled flag', { enabled: 'yes' }, { field: 'enabled', reason: 'not-boolean' }],
  ])('rejects %s with 400 and no write', async (_case, overrides, details) => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const before = readFileSync(configPath, 'utf8')
    const { routes } = mountOpeners(configPath)

    const { response, body } = await send(routes, 'POST', openerBody(overrides))

    expect(response.statusCode).toBe(400)
    expect(JSON.parse(body())).toEqual({
      code: 'invalid-opener',
      message: expect.any(String),
      details,
    })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('accepts png, jpg, jpeg, webp, and svg icon extensions case-insensitively', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const files = [...FILES, 'C:\\icons\\a.JPG', 'C:\\icons\\b.jpeg', 'C:\\icons\\c.webp']
    const host = createHostContext()
    const { platform } = createFakePlatform({ files })
    mount(host.ctx, { configPath, platform })

    for (const [index, icon] of ['C:\\icons\\a.JPG', 'C:\\icons\\b.jpeg', 'C:\\icons\\c.webp'].entries()) {
      const { response } = await send(
        host.routes,
        'POST',
        openerBody({ revision: 3 + index, name: `Opener ${index}`, icon }),
      )
      expect(response.statusCode).toBe(201)
    }
  })

  it('accepts paths pasted with surrounding quotes and stores them unquoted', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const { routes } = mountOpeners(configPath)

    const { response } = await send(
      routes,
      'POST',
      openerBody({ name: 'Quoted', exe: `  "${CODE_EXE}"  `, icon: `'${PNG_ICON}'` }),
    )

    expect(response.statusCode).toBe(201)
    const stored = JSON.parse(readFileSync(configPath, 'utf8')) as ConfigDocument
    expect(stored.openers.map((opener) => [opener.name, opener.exe, opener.icon])).toEqual([
      ['Fork', FORK.exe, null],
      ['Quoted', CODE_EXE, PNG_ICON],
    ])
  })

  it('rejects a path whose surrounding quotes do not match', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const before = readFileSync(configPath, 'utf8')
    const { routes } = mountOpeners(configPath)

    const { response, body } = await send(routes, 'POST', openerBody({ exe: `"${CODE_EXE}'` }))

    expect(response.statusCode).toBe(400)
    expect(JSON.parse(body())).toEqual({
      code: 'invalid-opener',
      message: expect.any(String),
      details: { field: 'exe', reason: 'not-absolute' },
    })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })
})

describe('unquotePath (R01.10)', () => {
  it.each([
    ['a double-quoted path', '"C:\\apps\\Code.exe"', 'C:\\apps\\Code.exe'],
    ['a single-quoted path', "'C:\\apps\\Code.exe'", 'C:\\apps\\Code.exe'],
    ['a quoted path with surrounding spaces', '  "C:\\apps\\Code.exe"  ', 'C:\\apps\\Code.exe'],
    ['an unquoted path', 'C:\\apps\\Code.exe', 'C:\\apps\\Code.exe'],
    ['mismatched quotes', '"C:\\apps\\Code.exe\'', '"C:\\apps\\Code.exe\''],
    ['a lone quote', '"', '"'],
    ['a pair of empty quotes', '""', ''],
    ['an empty string', '', ''],
  ])('normalizes %s', (_case, input, expected) => {
    expect(unquotePath(input)).toBe(expected)
  })
})

describe('opener write conflicts and failures (R01.16)', () => {
  it.each([['create', 'POST'] as const, ['update', 'PUT'] as const, ['delete', 'DELETE'] as const])(
    'answers 409 and leaves the stored bytes untouched on a stale %s',
    async (_name, method) => {
      const directory = temporaryDirectory()
      const configPath = join(directory, 'settings.json')
      writeSettings(configPath, documentWith())
      const before = readFileSync(configPath, 'utf8')
      const { routes } = mountOpeners(configPath)
      const body = method === 'DELETE' ? { revision: 2 } : openerBody({ revision: 2 })
      const url = method === 'POST' ? OPENERS_ROUTE : itemUrl('fork')

      const { response, body: payload } = await send(routes, method, body, { url })

      expect(response.statusCode).toBe(409)
      expect(JSON.parse(payload())).toEqual({
        code: 'revision-conflict',
        message: expect.any(String),
        details: { revision: 3 },
      })
      expect(readFileSync(configPath, 'utf8')).toBe(before)
    },
  )

  it('returns the read failure and never overwrites an invalid stored document', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, '{ not json')
    const before = readFileSync(configPath, 'utf8')
    const { routes } = mountOpeners(configPath)

    const { response, body } = await send(routes, 'POST', openerBody({ revision: 0 }))

    expect(response.statusCode).toBe(500)
    expect(JSON.parse(body())).toMatchObject({ code: 'config-invalid', details: { configPath } })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it.each([
    ['malformed JSON', '{ "revision": 3, ', 400, 'invalid-body'],
    ['a non-JSON content type', openerBody(), 415, 'unsupported-media-type'],
    ['an oversized body', JSON.stringify({ ...openerBody(), pad: 'a'.repeat(256 * 1024) }), 413, 'payload-too-large'],
    ['a revision that is not an integer', { ...openerBody(), revision: 1.5 }, 400, 'invalid-body'],
    ['an unknown body field', { ...openerBody(), force: true }, 400, 'invalid-body'],
  ] as const)('rejects %s', async (_case, body, status, code) => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, documentWith())
    const before = readFileSync(configPath, 'utf8')
    const { routes } = mountOpeners(configPath)

    const contentType = _case === 'a non-JSON content type' ? 'text/plain' : 'application/json; charset=utf-8'
    const { response, body: payload } = await send(routes, 'POST', body, { contentType })

    expect(response.statusCode).toBe(status)
    expect(JSON.parse(payload())).toMatchObject({ code })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('rejects a non-POST method on the collection route', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    const { routes } = mountOpeners(configPath)

    const { response, body } = await request(routeAt(routes, OPENERS_ROUTE), { method: 'GET', url: OPENERS_ROUTE })

    expect(response.statusCode).toBe(405)
    expect(response.headers.allow).toBe('POST')
    expect(JSON.parse(body())).toMatchObject({ code: 'method-not-allowed' })
  })

  it('rejects a method other than PUT or DELETE on an item route', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    const { routes } = mountOpeners(configPath)

    const { response, body } = await request(routeAt(routes, OPENERS_ROUTE), {
      method: 'POST',
      url: itemUrl('fork'),
      headers: { 'content-type': 'application/json' },
      body: '{}',
    })

    expect(response.statusCode).toBe(405)
    expect(response.headers.allow).toBe('PUT, DELETE')
    expect(JSON.parse(body())).toMatchObject({ code: 'method-not-allowed' })
  })
})
