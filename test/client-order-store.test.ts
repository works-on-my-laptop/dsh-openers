import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getConfigState,
  loadConfig,
  reorder,
  resetConfigStore,
  setEnabled,
  subscribeConfigState,
} from '../src/client/config-store'
import type { ConfigView, Entries, OpenerView } from '../src/shared/config'

const ENTRIES: Entries = {
  headerButton: 'flat',
  heroButton: 'flat',
  sessionHeader: 'menu',
  workspaceRow: 'menu',
}

function openerView(id: string, overrides: Partial<OpenerView> = {}): OpenerView {
  return {
    id,
    name: id,
    exe: `C:\\apps\\${id}.exe`,
    args: ['{path}'],
    icon: null,
    enabled: true,
    available: true,
    ...overrides,
  }
}

function view(revision: number, ids: readonly string[] = ['vscode', 'fork', 'terminal']): ConfigView {
  return {
    revision,
    configPath: 'C:\\demo\\.dsh\\plugins\\dsh-openers\\settings.json',
    platform: 'windows',
    entries: ENTRIES,
    openers: ids.map((id) => openerView(id)),
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

interface StubOptions {
  readonly config?: () => Promise<Response>
  readonly order?: (init: RequestInit) => Promise<Response>
  readonly enabled?: (url: string, init: RequestInit) => Promise<Response>
}

function stubApi(options: StubOptions = {}) {
  const calls: { url: string; init?: RequestInit }[] = []
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    calls.push(init === undefined ? { url } : { url, init })
    if (url === '/dsh-openers/config') return options.config?.() ?? jsonResponse(view(3))
    if (url === '/dsh-openers/order') {
      if (options.order === undefined) throw new Error('unexpected order request')
      return options.order(init ?? {})
    }
    if (url.startsWith('/dsh-openers/openers/')) {
      if (options.enabled === undefined) throw new Error('unexpected enabled request')
      return options.enabled(url, init ?? {})
    }
    throw new Error(`unexpected request: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  return calls
}

beforeEach(() => {
  resetConfigStore()
})

afterEach(() => {
  resetConfigStore()
  vi.unstubAllGlobals()
})

describe('order and enabled writes in the shared store (R01.6, R01.16)', () => {
  it('sends the complete order at the loaded revision and adopts the returned view', async () => {
    const calls = stubApi({
      order: async () => jsonResponse(view(4, ['terminal', 'vscode', 'fork'])),
    })
    await loadConfig()
    const savingStates: (boolean | undefined)[] = []
    const unsubscribe = subscribeSaving(savingStates)

    await reorder(['terminal', 'vscode', 'fork'])
    unsubscribe()

    const state = getConfigState()
    expect(state.view?.revision).toBe(4)
    expect(state.view?.openers.map((opener) => opener.id)).toEqual(['terminal', 'vscode', 'fork'])
    expect(state.saving).toBe(false)
    expect(savingStates[0]).toBe(true)
    expect(savingStates.at(-1)).toBe(false)

    const orderCall = calls.find((call) => call.url === '/dsh-openers/order')
    if (orderCall === undefined) throw new Error('expected one order request')
    expect(orderCall.init?.method).toBe('PUT')
    expect(JSON.parse(String(orderCall.init?.body))).toEqual({
      revision: 3,
      ids: ['terminal', 'vscode', 'fork'],
    })
  })

  it('sends one enabled flag through the encoded id route and adopts the returned view', async () => {
    const calls = stubApi({
      enabled: async () => jsonResponse(view(4)),
    })
    await loadConfig()

    await setEnabled('a b/c', false)

    expect(getConfigState().view).toEqual(view(4))
    const enabledCall = calls.find((call) => call.url === '/dsh-openers/openers/a%20b%2Fc/enabled')
    if (enabledCall === undefined) throw new Error('expected one enabled request')
    expect(enabledCall.init?.method).toBe('PUT')
    expect(JSON.parse(String(enabledCall.init?.body))).toEqual({ revision: 3, enabled: false })
  })

  it('refetches the view on 409 and keeps a conflict notice instead of overwriting', async () => {
    let loads = 0
    stubApi({
      config: async () => {
        loads += 1
        return loads === 1 ? jsonResponse(view(3)) : jsonResponse(view(9, ['terminal', 'fork', 'vscode']))
      },
      order: async () => jsonResponse({ code: 'revision-conflict', message: 'stale', details: { revision: 9 } }, 409),
    })
    await loadConfig()
    const revisions: (number | undefined)[] = []
    const unsubscribe = subscribeViewRevision(revisions)

    await reorder(['vscode', 'fork', 'terminal'])
    unsubscribe()

    const state = getConfigState()
    expect(loads).toBe(2)
    expect(state.status).toBe('ready')
    expect(state.saving).toBe(false)
    expect(state.view?.revision).toBe(9)
    expect(state.view?.openers.map((opener) => opener.id)).toEqual(['terminal', 'fork', 'vscode'])
    expect(state.conflict).toEqual({ code: 'revision-conflict', message: 'stale' })
    expect(state.writeError).toBeUndefined()
    // The stale view stayed visible while the refetch ran instead of dropping to an empty one.
    expect(revisions).toContain(3)
  })

  it('refetches and reports a conflict on a stale enabled toggle too', async () => {
    let loads = 0
    stubApi({
      config: async () => {
        loads += 1
        return loads === 1 ? jsonResponse(view(3)) : jsonResponse(view(9))
      },
      enabled: async () => jsonResponse({ code: 'revision-conflict', message: 'stale', details: { revision: 9 } }, 409),
    })
    await loadConfig()

    await setEnabled('vscode', false)

    expect(loads).toBe(2)
    expect(getConfigState()).toMatchObject({
      status: 'ready',
      view: view(9),
      conflict: { code: 'revision-conflict', message: 'stale' },
    })
  })

  it('keeps the current view, skips the refetch, and reports an inline failure for other errors', async () => {
    let loads = 0
    stubApi({
      config: async () => {
        loads += 1
        return jsonResponse(view(3))
      },
      order: async () => jsonResponse({ code: 'invalid-order', message: 'bad order' }, 400),
    })
    await loadConfig()

    await reorder(['vscode', 'fork', 'terminal'])

    const state = getConfigState()
    expect(loads).toBe(1)
    expect(state.view).toEqual(view(3))
    expect(state.saving).toBe(false)
    expect(state.writeError).toEqual({ code: 'invalid-order', message: 'bad order' })
    expect(state.conflict).toBeUndefined()
  })

  it('clears an earlier conflict notice when a later write succeeds', async () => {
    let orders = 0
    stubApi({
      order: async () => {
        orders += 1
        return orders === 1
          ? jsonResponse({ code: 'revision-conflict', message: 'stale', details: { revision: 9 } }, 409)
          : jsonResponse(view(4, ['terminal', 'fork', 'vscode']))
      },
    })
    await loadConfig()

    await reorder(['terminal', 'fork', 'vscode'])
    expect(getConfigState().conflict).toBeDefined()

    await reorder(['terminal', 'fork', 'vscode'])
    expect(getConfigState().conflict).toBeUndefined()
    expect(getConfigState().view?.revision).toBe(4)
  })
})

function subscribeSaving(states: (boolean | undefined)[]): () => void {
  return subscribeConfigState(() => states.push(getConfigState().saving))
}

function subscribeViewRevision(revisions: (number | undefined)[]): () => void {
  return subscribeConfigState(() => revisions.push(getConfigState().view?.revision))
}
