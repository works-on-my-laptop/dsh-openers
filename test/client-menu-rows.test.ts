import { afterEach, describe, expect, it, vi } from 'vitest'
import { getFailureState, resetFailureStore } from '../src/client/failure-store'
import { entryMenuActions, openerRows } from '../src/client/menu-rows'
import { type ConfigView, DEFAULT_ENTRIES, type DisplayMode, type OpenerView } from '../src/shared/config'

/** The bound locale function a registration supplies; keys stand in for copy. */
const translate: DshClient.Translate = (key) => key

function openerView(id: string, overrides: Partial<OpenerView> = {}): OpenerView {
  return {
    id,
    name: `name-${id}`,
    exe: `C:\\apps\\${id}.exe`,
    args: ['{path}'],
    icon: null,
    enabled: true,
    available: true,
    ...overrides,
  }
}

function configView(openers: readonly OpenerView[], overrides: Partial<typeof DEFAULT_ENTRIES> = {}): ConfigView {
  return {
    revision: 1,
    configPath: 'C:\\home\\.dsh\\plugins\\dsh-openers\\settings.json',
    platform: 'windows',
    entries: { ...DEFAULT_ENTRIES, ...overrides },
    openers,
  }
}

const DIRECTORY = 'C:\\work\\project'

/** The config revision every row carries into its icon URL. */
const REVISION = 7

afterEach(() => {
  resetFailureStore()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('opener menu rows (R01.5, R01.6, R01.12)', () => {
  it('builds one row per opener in config order, labelled and keyed for the menu icon', () => {
    const rows = openerRows([openerView('vscode'), openerView('terminal')], DIRECTORY, REVISION)

    expect(rows.map((row) => row.id)).toEqual(['dsh-openers.vscode', 'dsh-openers.terminal'])
    expect(rows.map((row) => row.label)).toEqual(['name-vscode', 'name-terminal'])
    expect(rows.every((row) => typeof row.run === 'function')).toBe(true)
    expect(rows.map((row) => row.icon)).toEqual([
      { key: 'dsh-openers.opener', src: '/dsh-openers/icon/vscode?v=7' },
      { key: 'dsh-openers.opener', src: '/dsh-openers/icon/terminal?v=7' },
    ])
  })

  it('carries the Host icon URL whether or not the opener has a custom icon', () => {
    const rows = openerRows(
      [openerView('vscode', { icon: 'C:\\icons\\code.png' }), openerView('fork', { icon: null })],
      DIRECTORY,
      REVISION,
    )

    expect(rows.map((row) => row.icon)).toEqual([
      { key: 'dsh-openers.opener', src: '/dsh-openers/icon/vscode?v=7' },
      { key: 'dsh-openers.opener', src: '/dsh-openers/icon/fork?v=7' },
    ])
  })
})

describe('context-menu entry contributions (R01.5, R01.6)', () => {
  it('lists the usable openers directly for the session-header menu in flat mode', () => {
    const view = configView([openerView('vscode'), openerView('terminal')], { sessionHeader: 'flat' })

    const rows = entryMenuActions(view, 'sessionHeader', DIRECTORY, translate)

    expect(rows.map((row) => row.label)).toEqual(['name-vscode', 'name-terminal'])
    expect(rows.every((row) => row.children === undefined)).toBe(true)
  })

  it('collects the usable openers under one localized parent for the workspace row in menu mode', () => {
    const view = configView([openerView('vscode'), openerView('terminal')], { workspaceRow: 'menu' })

    const rows = entryMenuActions(view, 'workspaceRow', DIRECTORY, translate)

    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ id: 'dsh-openers.openWith', label: 'menu.openWith' })
    expect(rows[0]?.icon).toEqual({ key: 'dsh-openers.opener' })
    expect(rows[0]?.children?.map((row) => row.label)).toEqual(['name-vscode', 'name-terminal'])
  })

  it('keeps image URLs on flat rows while the parent row dispatches the shared glyph (R02.10)', () => {
    const openers = [openerView('vscode'), openerView('terminal')]

    const flatRows = entryMenuActions(
      configView(openers, { workspaceRow: 'flat' }),
      'workspaceRow',
      DIRECTORY,
      translate,
    )
    const parentRows = entryMenuActions(
      configView(openers, { workspaceRow: 'menu' }),
      'workspaceRow',
      DIRECTORY,
      translate,
    )

    expect(flatRows.map((row) => row.icon)).toEqual([
      { key: 'dsh-openers.opener', src: '/dsh-openers/icon/vscode?v=1' },
      { key: 'dsh-openers.opener', src: '/dsh-openers/icon/terminal?v=1' },
    ])
    expect(parentRows[0]?.icon).toEqual({ key: 'dsh-openers.opener' })
    expect(parentRows[0]?.icon).not.toHaveProperty('src')
    expect(parentRows[0]?.children?.map((row) => row.icon)).toEqual([
      { key: 'dsh-openers.opener', src: '/dsh-openers/icon/vscode?v=1' },
      { key: 'dsh-openers.opener', src: '/dsh-openers/icon/terminal?v=1' },
    ])
  })

  it.each<DisplayMode>(['hidden', 'menu', 'flat'])('contributes nothing in %s mode without a usable opener', (mode) => {
    const view = configView([openerView('fork', { enabled: false }), openerView('code', { available: false })], {
      sessionHeader: mode,
      workspaceRow: mode,
    })

    expect(entryMenuActions(view, 'sessionHeader', DIRECTORY, translate)).toEqual([])
    expect(entryMenuActions(view, 'workspaceRow', DIRECTORY, translate)).toEqual([])
  })

  it('contributes nothing in hidden mode even when openers are usable', () => {
    const view = configView([openerView('vscode')], { sessionHeader: 'hidden', workspaceRow: 'hidden' })

    expect(entryMenuActions(view, 'sessionHeader', DIRECTORY, translate)).toEqual([])
    expect(entryMenuActions(view, 'workspaceRow', DIRECTORY, translate)).toEqual([])
  })

  it('skips the contribution when the session has no directory', () => {
    const view = configView([openerView('vscode')], { sessionHeader: 'flat' })

    expect(entryMenuActions(view, 'sessionHeader', undefined, translate)).toEqual([])
    expect(entryMenuActions(view, 'sessionHeader', '', translate)).toEqual([])
  })

  it('skips the contribution before the config view is loaded', () => {
    expect(entryMenuActions(undefined, 'workspaceRow', DIRECTORY, translate)).toEqual([])
  })

  it('never adds a parent row of its own in flat mode', () => {
    const view = configView([openerView('vscode')], { workspaceRow: 'flat' })

    const rows = entryMenuActions(view, 'workspaceRow', DIRECTORY, translate)

    expect(rows.map((row) => row.id)).toEqual(['dsh-openers.vscode'])
  })
})

describe('opener row execution (R01.13)', () => {
  it('launches through the Host open route with only the opener id and the directory', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    const row = openerRows([openerView('vscode')], DIRECTORY, REVISION)[0]
    if (row?.run === undefined) throw new Error('expected one executable row')

    row.run()

    await vi.waitFor(() => {
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })
    const [route, init] = fetchMock.mock.calls[0] as unknown as [string, { body: string }]
    expect(route).toBe('/dsh-openers/open')
    expect(JSON.parse(init.body)).toEqual({ openerId: 'vscode', path: DIRECTORY })
  })

  it('reports a failed launch to the shared failure store instead of a toast', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: false,
        status: 502,
        json: async () => ({ code: 'launch-failed', message: 'boom', details: { reason: 'spawn ENOENT' } }),
      })),
    )
    const row = openerRows([openerView('vscode')], DIRECTORY, REVISION)[0]
    if (row?.run === undefined) throw new Error('expected one executable row')

    await row.run()

    const current = getFailureState().current
    expect(current?.failure).toMatchObject({ code: 'launch-failed', message: 'boom' })
    expect(current?.failure.details).toEqual({ reason: 'spawn ENOENT' })
    expect(current?.facts).toMatchObject({ openerName: 'name-vscode', directory: DIRECTORY })
    expect(typeof current?.facts.retry).toBe('function')
  })

  it('stays silent when the launch succeeds', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200 })),
    )
    const row = openerRows([openerView('vscode')], DIRECTORY, REVISION)[0]
    if (row?.run === undefined) throw new Error('expected one executable row')

    await row.run()

    expect(getFailureState().current).toBeUndefined()
  })
})
