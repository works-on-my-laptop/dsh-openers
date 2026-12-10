import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ApiError,
  deleteOpener,
  fetchConfig,
  openConfigFile,
  openWorkspace,
  postOpener,
  putEnabled,
  putEntries,
  putOpener,
  putOrder,
} from '../src/client/api'

const DIRECTORY = 'C:\\workspace\\demo'

const OPENER_INPUT = {
  name: 'VS Code',
  exe: 'C:\\apps\\Code.exe',
  args: ['{path}'],
  icon: null,
  enabled: true,
} as const

const ENTRIES = {
  headerButton: 'flat',
  heroButton: 'flat',
  sessionHeader: 'menu',
  workspaceRow: 'menu',
} as const

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('client API', () => {
  it('posts only the opener id and the workspace path', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => jsonResponse({ opened: true }))
    vi.stubGlobal('fetch', fetchMock)

    await openWorkspace('vscode', DIRECTORY)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const call = fetchMock.mock.calls[0]
    if (call === undefined) throw new Error('expected one request')
    const [url, init] = call
    expect(url).toBe('/dsh-openers/open')
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('same-origin')
    expect(init.cache).toBe('no-store')
    expect(init.headers).toEqual({ 'content-type': 'application/json' })
    const payload = JSON.parse(String(init.body)) as Record<string, unknown>
    expect(payload).toEqual({ openerId: 'vscode', path: DIRECTORY })
    expect(Object.keys(payload).sort()).toEqual(['openerId', 'path'])
  })

  it('surfaces the Host error code and message on a refused launch', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ code: 'opener-disabled', message: 'opener "fork" is disabled' }, 400)),
    )

    const failure = openWorkspace('fork', DIRECTORY)
    await expect(failure).rejects.toBeInstanceOf(ApiError)
    await expect(failure).rejects.toMatchObject({
      status: 400,
      code: 'opener-disabled',
      message: 'opener "fork" is disabled',
    })
  })

  it('asks the Host to open the fixed config folder without sending any path', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({ opened: true }))
    vi.stubGlobal('fetch', fetchMock)

    await openConfigFile()

    const call = fetchMock.mock.calls[0]
    if (call === undefined) throw new Error('expected one request')
    const [url, init] = call
    expect(url).toBe('/dsh-openers/open-config')
    expect(init?.method).toBe('POST')
    expect(init?.credentials).toBe('same-origin')
    expect(init?.cache).toBe('no-store')
    expect(init?.body).toBeUndefined()
  })

  it('reads the config view from the same-origin route', async () => {
    const view = {
      revision: 0,
      configPath: 'C:\\demo\\.dsh\\plugins\\dsh-openers\\settings.json',
      platform: 'windows',
      entries: { headerButton: 'flat', heroButton: 'flat', sessionHeader: 'menu', workspaceRow: 'menu' },
      openers: [],
    }
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse(view))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchConfig()).resolves.toEqual(view)

    const call = fetchMock.mock.calls[0]
    if (call === undefined) throw new Error('expected one request')
    expect(call[0]).toBe('/dsh-openers/config')
    expect(call[1]?.credentials).toBe('same-origin')
    expect(call[1]?.cache).toBe('no-store')
  })

  it('puts the complete entries object together with the revision it read', async () => {
    const view = {
      revision: 4,
      configPath: 'C:\\demo\\.dsh\\plugins\\dsh-openers\\settings.json',
      platform: 'windows',
      entries: { ...ENTRIES, headerButton: 'menu' },
      openers: [],
    }
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse(view))
    vi.stubGlobal('fetch', fetchMock)

    await expect(putEntries(3, { ...ENTRIES, headerButton: 'menu' })).resolves.toEqual(view)

    const call = fetchMock.mock.calls[0]
    if (call === undefined) throw new Error('expected one request')
    const [url, init] = call
    expect(url).toBe('/dsh-openers/entries')
    expect(init?.method).toBe('PUT')
    expect(init?.credentials).toBe('same-origin')
    expect(init?.cache).toBe('no-store')
    expect(init?.headers).toEqual({ 'content-type': 'application/json' })
    expect(JSON.parse(String(init?.body))).toEqual({ revision: 3, entries: { ...ENTRIES, headerButton: 'menu' } })
  })

  it('surfaces a revision conflict as a coded error with its details', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ code: 'revision-conflict', message: 'stale revision', details: { revision: 7 } }, 409),
      ),
    )

    const failure = putEntries(3, ENTRIES)
    await expect(failure).rejects.toBeInstanceOf(ApiError)
    await expect(failure).rejects.toMatchObject({
      status: 409,
      code: 'revision-conflict',
      message: 'stale revision',
      details: { revision: 7 },
    })
  })

  it('puts the complete opener order together with the revision it read', async () => {
    const view = {
      revision: 4,
      configPath: 'C:\\demo\\.dsh\\plugins\\dsh-openers\\settings.json',
      platform: 'windows',
      entries: ENTRIES,
      openers: [],
    }
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse(view))
    vi.stubGlobal('fetch', fetchMock)

    await expect(putOrder(3, ['fork', 'vscode'])).resolves.toEqual(view)

    const call = fetchMock.mock.calls[0]
    if (call === undefined) throw new Error('expected one request')
    const [url, init] = call
    expect(url).toBe('/dsh-openers/order')
    expect(init?.method).toBe('PUT')
    expect(init?.credentials).toBe('same-origin')
    expect(init?.cache).toBe('no-store')
    expect(init?.headers).toEqual({ 'content-type': 'application/json' })
    expect(JSON.parse(String(init?.body))).toEqual({ revision: 3, ids: ['fork', 'vscode'] })
  })

  it('toggles one opener under its encoded enabled route', async () => {
    const view = {
      revision: 4,
      configPath: 'C:\\demo\\.dsh\\plugins\\dsh-openers\\settings.json',
      platform: 'windows',
      entries: ENTRIES,
      openers: [],
    }
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse(view))
    vi.stubGlobal('fetch', fetchMock)

    await expect(putEnabled('a b/c', 3, false)).resolves.toEqual(view)

    const call = fetchMock.mock.calls[0]
    if (call === undefined) throw new Error('expected one request')
    const [url, init] = call
    expect(url).toBe('/dsh-openers/openers/a%20b%2Fc/enabled')
    expect(init?.method).toBe('PUT')
    expect(init?.credentials).toBe('same-origin')
    expect(init?.cache).toBe('no-store')
    expect(init?.headers).toEqual({ 'content-type': 'application/json' })
    expect(JSON.parse(String(init?.body))).toEqual({ revision: 3, enabled: false })
  })

  it('creates an opener with the revision it read', async () => {
    const opener = {
      id: 'vs-code',
      name: 'VS Code',
      exe: 'C:\\apps\\Code.exe',
      args: ['{path}'],
      icon: null,
      enabled: true,
      available: true,
    }
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => jsonResponse({ opener, revision: 4 }, 201))
    vi.stubGlobal('fetch', fetchMock)

    await expect(postOpener(3, OPENER_INPUT)).resolves.toEqual({ opener, revision: 4 })

    const call = fetchMock.mock.calls[0]
    if (call === undefined) throw new Error('expected one request')
    const [url, init] = call
    expect(url).toBe('/dsh-openers/openers')
    expect(init.method).toBe('POST')
    expect(init.credentials).toBe('same-origin')
    expect(init.cache).toBe('no-store')
    expect(init.headers).toEqual({ 'content-type': 'application/json' })
    expect(JSON.parse(String(init.body))).toEqual({ revision: 3, ...OPENER_INPUT })
  })

  it('edits an opener under its encoded id', async () => {
    const opener = {
      id: 'a b',
      name: 'A B',
      exe: 'C:\\apps\\Code.exe',
      args: [],
      icon: null,
      enabled: false,
      available: true,
    }
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => jsonResponse({ opener, revision: 5 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(putOpener('a b', 4, { ...OPENER_INPUT, name: 'A B', enabled: false })).resolves.toEqual({
      opener,
      revision: 5,
    })

    const call = fetchMock.mock.calls[0]
    if (call === undefined) throw new Error('expected one request')
    expect(call[0]).toBe('/dsh-openers/openers/a%20b')
    expect(call[1].method).toBe('PUT')
    expect(JSON.parse(String(call[1].body))).toEqual({
      revision: 4,
      ...OPENER_INPUT,
      name: 'A B',
      enabled: false,
    })
  })

  it('deletes an opener with the revision it read', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => jsonResponse({ revision: 6 }))
    vi.stubGlobal('fetch', fetchMock)

    await expect(deleteOpener('vs-code', 5)).resolves.toEqual({ revision: 6 })

    const call = fetchMock.mock.calls[0]
    if (call === undefined) throw new Error('expected one request')
    expect(call[0]).toBe('/dsh-openers/openers/vs-code')
    expect(call[1].method).toBe('DELETE')
    expect(JSON.parse(String(call[1].body))).toEqual({ revision: 5 })
  })

  it('surfaces the invalid-opener field and reason for the form', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse(
          { code: 'invalid-opener', message: 'duplicate', details: { field: 'name', reason: 'duplicate' } },
          400,
        ),
      ),
    )

    await expect(postOpener(3, OPENER_INPUT)).rejects.toMatchObject({
      status: 400,
      code: 'invalid-opener',
      details: { field: 'name', reason: 'duplicate' },
    })
  })
})
