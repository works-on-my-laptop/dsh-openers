import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createOpener,
  getConfigState,
  loadConfig,
  removeOpener,
  resetConfigStore,
  subscribeConfigState,
  updateOpener,
} from '../src/client/config-store'
import type { ConfigView, Entries, OpenerView } from '../src/shared/config'

const ENTRIES: Entries = {
  headerButton: 'flat',
  heroButton: 'flat',
  sessionHeader: 'menu',
  workspaceRow: 'menu',
}

const VSCODE = 'C:\\apps\\Code.exe'
const TERMINAL = 'C:\\apps\\Terminal.exe'

function openerView(id: string, overrides: Partial<OpenerView> = {}): OpenerView {
  return {
    id,
    name: id,
    exe: VSCODE,
    args: ['{path}'],
    icon: null,
    enabled: true,
    available: true,
    ...overrides,
  }
}

function view(revision: number, openers: readonly OpenerView[] = [openerView('vscode')]): ConfigView {
  return {
    revision,
    configPath: 'C:\\demo\\.dsh\\plugins\\dsh-openers\\settings.json',
    platform: 'windows',
    entries: ENTRIES,
    openers,
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

interface StubOptions {
  readonly config: () => Promise<Response>
  readonly mutate: (url: string, init: RequestInit) => Promise<Response>
}

function stubApi(options: StubOptions) {
  const calls: { url: string; init?: RequestInit }[] = []
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(init === undefined ? { url } : { url, init })
    if (url === '/dsh-openers/config') return options.config()
    return options.mutate(url, init ?? {})
  })
  vi.stubGlobal('fetch', fetchMock)
  return calls
}

const INPUT = {
  name: 'Terminal',
  exe: TERMINAL,
  args: ['-d', '{path}'],
  icon: null,
  enabled: true,
} as const

beforeEach(() => {
  resetConfigStore()
})

afterEach(() => {
  resetConfigStore()
  vi.unstubAllGlobals()
})

describe('opener mutations in the shared store (R01.16, R01.17)', () => {
  it('creates an opener at the loaded revision and adopts the refetched list', async () => {
    let loads = 0
    const calls = stubApi({
      config: async () => {
        loads += 1
        return loads === 1
          ? jsonResponse(view(3))
          : jsonResponse(view(4, [openerView('vscode'), openerView('terminal', { name: 'Terminal', exe: TERMINAL })]))
      },
      mutate: async () =>
        jsonResponse({ opener: openerView('terminal', { name: 'Terminal', exe: TERMINAL }), revision: 4 }, 201),
    })
    await loadConfig()
    const saving: (boolean | undefined)[] = []
    subscribeConfigState(() => {
      saving.push(getConfigState().saving)
    })

    await expect(createOpener({ ...INPUT })).resolves.toEqual({ ok: true })

    const state = getConfigState()
    expect(state.status).toBe('ready')
    expect(state.saving).toBe(false)
    expect(state.view?.revision).toBe(4)
    expect(state.view?.openers.map((opener) => opener.id)).toEqual(['vscode', 'terminal'])
    expect(saving[0]).toBe(true)
    expect(saving.at(-1)).toBe(false)

    const post = calls.find((call) => call.url === '/dsh-openers/openers')
    if (post === undefined) throw new Error('expected one create request')
    expect(post.init?.method).toBe('POST')
    expect(JSON.parse(String(post.init?.body))).toEqual({ revision: 3, ...INPUT })
    expect(loads).toBe(2)
  })

  it('returns the Host argsIgnored marker after a successful save (R03.5)', async () => {
    let loads = 0
    stubApi({
      config: async () => {
        loads += 1
        return loads === 1 ? jsonResponse(view(3)) : jsonResponse(view(4, [openerView('bundle', { name: 'Bundle' })]))
      },
      mutate: async () =>
        jsonResponse({ opener: openerView('bundle', { name: 'Bundle' }), revision: 4, argsIgnored: true }, 201),
    })
    await loadConfig()

    await expect(createOpener({ ...INPUT, name: 'Bundle' })).resolves.toEqual({ ok: true, argsIgnored: true })
  })

  it('edits an opener through its encoded id and adopts the refetched list', async () => {
    let loads = 0
    const calls = stubApi({
      config: async () => {
        loads += 1
        return loads === 1 ? jsonResponse(view(3)) : jsonResponse(view(4, [openerView('vscode', { name: 'Insiders' })]))
      },
      mutate: async () => jsonResponse({ opener: openerView('vscode', { name: 'Insiders' }), revision: 4 }),
    })
    await loadConfig()

    await expect(updateOpener('a b/c', { ...INPUT, name: 'Insiders' })).resolves.toEqual({ ok: true })

    expect(getConfigState().view?.openers[0]?.name).toBe('Insiders')
    const put = calls.find((call) => call.init?.method === 'PUT')
    if (put === undefined) throw new Error('expected one edit request')
    expect(put.url).toBe('/dsh-openers/openers/a%20b%2Fc')
    expect(JSON.parse(String(put.init?.body))).toEqual({ revision: 3, ...INPUT, name: 'Insiders' })
  })

  it('deletes an opener with the loaded revision and adopts the refetched list', async () => {
    let loads = 0
    const calls = stubApi({
      config: async () => {
        loads += 1
        return loads === 1 ? jsonResponse(view(3)) : jsonResponse(view(4, []))
      },
      mutate: async () => jsonResponse({ revision: 4 }),
    })
    await loadConfig()

    await expect(removeOpener('vscode')).resolves.toEqual({ ok: true })

    expect(getConfigState().view?.openers).toEqual([])
    const remove = calls.find((call) => call.init?.method === 'DELETE')
    if (remove === undefined) throw new Error('expected one delete request')
    expect(remove.url).toBe('/dsh-openers/openers/vscode')
    expect(JSON.parse(String(remove.init?.body))).toEqual({ revision: 3 })
  })

  it('returns the Host validation failure without touching the current view', async () => {
    let loads = 0
    stubApi({
      config: async () => {
        loads += 1
        return jsonResponse(view(3))
      },
      mutate: async () =>
        jsonResponse(
          { code: 'invalid-opener', message: 'duplicate name', details: { field: 'name', reason: 'duplicate' } },
          400,
        ),
    })
    await loadConfig()

    const result = await createOpener({ ...INPUT })

    expect(result).toEqual({
      ok: false,
      error: { code: 'invalid-opener', message: 'duplicate name', details: { field: 'name', reason: 'duplicate' } },
    })
    expect(getConfigState()).toMatchObject({ status: 'ready', saving: false, view: view(3) })
    expect(loads).toBe(1)
  })

  it('keeps a revision conflict for the form and never overwrites the view', async () => {
    stubApi({
      config: async () => jsonResponse(view(3)),
      mutate: async () => jsonResponse({ code: 'revision-conflict', message: 'stale', details: { revision: 9 } }, 409),
    })
    await loadConfig()

    const result = await updateOpener('vscode', { ...INPUT })

    expect(result).toEqual({
      ok: false,
      error: { code: 'revision-conflict', message: 'stale', details: { revision: 9 } },
    })
    expect(getConfigState()).toMatchObject({ status: 'ready', saving: false, view: view(3) })
  })

  it('refuses to mutate before the first successful load', async () => {
    const calls = stubApi({
      config: async () => jsonResponse(view(3)),
      mutate: async () => jsonResponse({ revision: 4 }),
    })

    const result = await removeOpener('vscode')

    expect(result).toMatchObject({ ok: false, error: { code: 'config-unavailable' } })
    expect(calls).toEqual([])
  })
})
