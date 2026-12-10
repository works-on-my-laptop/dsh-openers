import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  ensureConfigLoaded,
  getConfigState,
  loadConfig,
  resetConfigStore,
  saveEntries,
  subscribeConfigState,
} from '../src/client/config-store'
import type { ConfigView, Entries, OpenerView } from '../src/shared/config'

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

function openerView(id: string): OpenerView {
  return {
    id,
    name: id,
    exe: `C:\\apps\\${id}.exe`,
    args: ['{path}'],
    icon: null,
    enabled: true,
    available: true,
  }
}

function view(revision: number, entries: Entries = ENTRIES): ConfigView {
  return {
    revision,
    configPath: 'C:\\demo\\.dsh\\plugins\\dsh-openers\\settings.json',
    platform: 'windows',
    entries,
    openers: [openerView('vscode')],
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

function stubApi(handlers: { config?: () => Promise<Response>; entries?: (init: RequestInit) => Promise<Response> }) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/dsh-openers/config') return handlers.config?.() ?? jsonResponse(view(3))
    if (url === '/dsh-openers/entries') {
      if (handlers.entries === undefined) throw new Error('unexpected entries request')
      return handlers.entries(init ?? {})
    }
    throw new Error(`unexpected request: ${url}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

beforeEach(() => {
  resetConfigStore()
})

afterEach(() => {
  resetConfigStore()
  vi.unstubAllGlobals()
})

describe('client config store (R01.16, R01.17, R01.24)', () => {
  it('starts idle', () => {
    expect(getConfigState()).toEqual({ status: 'idle' })
  })

  it('loads the config view and notifies subscribers', async () => {
    stubApi({})
    const notifications: string[] = []
    subscribeConfigState(() => notifications.push(getConfigState().status))

    await loadConfig()

    expect(getConfigState()).toEqual({ status: 'ready', view: view(3), error: undefined, saving: false })
    expect(notifications[0]).toBe('loading')
    expect(notifications.at(-1)).toBe('ready')
  })

  it('keeps the structured error of an unreadable config for the settings page', async () => {
    stubApi({
      config: async () =>
        jsonResponse(
          {
            code: 'config-invalid',
            message: 'the opener config is not valid JSON',
            details: { configPath: 'C:\\demo\\settings.json' },
          },
          500,
        ),
    })

    await loadConfig()

    const state = getConfigState()
    expect(state.status).toBe('error')
    expect(state.view).toBeUndefined()
    expect(state.error).toMatchObject({
      code: 'config-invalid',
      configPath: 'C:\\demo\\settings.json',
    })
  })

  it('keeps the schema issues of an invalid config for the inline block', async () => {
    stubApi({
      config: async () =>
        jsonResponse(
          {
            code: 'config-invalid',
            message: 'the opener config does not match the expected shape',
            details: {
              configPath: 'C:\\demo\\settings.json',
              issues: [
                { code: 'invalid_type', path: ['openers', 0, 'exe'], message: 'Expected string, received number' },
                { code: 'custom', message: 'the document is empty' },
              ],
            },
          },
          500,
        ),
    })

    await loadConfig()

    expect(getConfigState().error).toMatchObject({
      code: 'config-invalid',
      configPath: 'C:\\demo\\settings.json',
      issues: [
        { path: 'openers.0.exe', message: 'Expected string, received number' },
        { path: '', message: 'the document is empty' },
      ],
    })
  })

  it('reports a transport failure as a generic error instead of throwing', async () => {
    stubApi({
      config: async () => {
        throw new TypeError('Failed to fetch')
      },
    })

    await expect(loadConfig()).resolves.toBeUndefined()
    expect(getConfigState()).toMatchObject({ status: 'error', error: { code: 'request-failed' } })
  })

  it('writes the complete entries object at the loaded revision and adopts the returned view', async () => {
    const fetchMock = stubApi({ entries: async () => jsonResponse(view(4, NEW_ENTRIES)) })
    await loadConfig()
    const savingStates: (boolean | undefined)[] = []
    subscribeConfigState(() => savingStates.push(getConfigState().saving))

    await saveEntries(NEW_ENTRIES)

    expect(getConfigState()).toEqual({ status: 'ready', view: view(4, NEW_ENTRIES), error: undefined, saving: false })
    expect(savingStates[0]).toBe(true)
    expect(savingStates.at(-1)).toBe(false)

    const entriesCall = fetchMock.mock.calls.find(([url]) => url === '/dsh-openers/entries')
    if (entriesCall === undefined) throw new Error('expected one entries request')
    const init = entriesCall[1]
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(String(init?.body))).toEqual({ revision: 3, entries: NEW_ENTRIES })
  })

  it('adopts nothing on a revision conflict and remembers the conflict for the page', async () => {
    stubApi({
      entries: async () => jsonResponse({ code: 'revision-conflict', message: 'stale', details: { revision: 7 } }, 409),
    })
    await loadConfig()

    await saveEntries(NEW_ENTRIES)

    const state = getConfigState()
    expect(state.view).toEqual(view(3))
    expect(state.saving).toBe(false)
    expect(state.saveError).toEqual({ code: 'revision-conflict', message: 'stale', configPath: undefined })
  })

  it('adopts nothing when the Host rejects the body and keeps the rejection code', async () => {
    stubApi({
      entries: async () => jsonResponse({ code: 'invalid-entries', message: 'bad modes' }, 400),
    })
    await loadConfig()

    await saveEntries(NEW_ENTRIES)

    expect(getConfigState().view).toEqual(view(3))
    expect(getConfigState().saveError).toMatchObject({ code: 'invalid-entries' })
  })

  it('resets to idle so unloading leaves no retained state', async () => {
    stubApi({})
    await loadConfig()
    expect(getConfigState().status).toBe('ready')

    resetConfigStore()

    expect(getConfigState()).toEqual({ status: 'idle' })
  })
})

describe('first use from a context menu (R01.5)', () => {
  it('loads the view when a menu opens before any subscribing component mounted', async () => {
    const fetchMock = stubApi({})

    await ensureConfigLoaded()

    expect(getConfigState().status).toBe('ready')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('reuses a ready view instead of requesting it again', async () => {
    const fetchMock = stubApi({})

    await ensureConfigLoaded()
    await ensureConfigLoaded()

    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('shares one in-flight request between two openings', async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const fetchMock = stubApi({
      config: async () => {
        await gate
        return jsonResponse(view(3))
      },
    })

    const first = ensureConfigLoaded()
    const second = ensureConfigLoaded()
    release?.()
    await Promise.all([first, second])

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(getConfigState().status).toBe('ready')
  })

  it('retries after a failed read so an external fix reaches the next menu', async () => {
    let attempts = 0
    stubApi({
      config: async () => {
        attempts += 1
        return attempts === 1
          ? jsonResponse({ code: 'config-invalid', message: 'bad config' }, 500)
          : jsonResponse(view(4))
      },
    })

    await ensureConfigLoaded()
    expect(getConfigState().status).toBe('error')

    await ensureConfigLoaded()

    expect(getConfigState()).toMatchObject({ status: 'ready', view: view(4) })
  })
})
