import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createFakeLocaleRegistry } from './support/locale'

const MODULE_ID = 'dsh-openers'
const NS = 'dsh-openers'
const SETTINGS_SECTION = 'settings.section'
const HEADER_ACTIONS = 'conversation.session.header.actions'
const HERO_OPTIONS = 'conversation.hero.options'
const ICON_SLOT = 'contextMenu.icon'
const OVERLAY_SLOT = 'shell.overlay'
const OPENERS_TARGET = 'dsh-openers.openers'
const SESSION_HEADER_TARGET = 'sessionHeader'
const WORKSPACE_TARGET = 'workspace'

interface CapturedRegistration {
  options: DshClient.SlotRegistrationOptions
  component: unknown
}

/** Minimal React stand-in: the factory loads it, no component renders here. */
const reactStub = {
  createElement: () => null,
  Fragment: Symbol('react.fragment'),
  useState: () => [undefined, () => {}],
  useEffect: () => {},
  useSyncExternalStore: () => undefined,
}

const jsxRuntimeStub = {
  jsx: () => null,
  jsxs: () => null,
  Fragment: reactStub.Fragment,
}

const reactDomStub = {
  createPortal: (node: unknown) => node,
}

function fakeRequire(specifier: string): unknown {
  if (specifier === 'react') return reactStub
  if (specifier === 'react/jsx-runtime') return jsxRuntimeStub
  if (specifier === 'react-dom') return reactDomStub
  throw new Error(`unexpected module request: ${specifier}`)
}

/** Execute the built wrapper against a fake page module loader. */
function loadClientBundle(): DshClient.ModuleRegistration[] {
  const registrations: DshClient.ModuleRegistration[] = []
  vi.stubGlobal('window', {
    __ModuleLoader__: {
      load(registration: DshClient.ModuleRegistration) {
        registrations.push(registration)
      },
    },
  })
  const source = readFileSync(join(process.cwd(), 'dist', 'client.js'), 'utf8')
  vm.runInThisContext(source, { filename: 'dist/client.js' })
  return registrations
}

/** Options that shape the fake runtime the bundle sees. */
interface ClientContextOptions {
  /**
   * Make the optional `settingsNavigation` read throw, as Cordis does when a
   * service is not registered. The config-error row must survive that.
   */
  readonly throwingSettingsNavigation?: boolean
  /**
   * A locale registry the plugin registers into and translates through. The
   * default key-echo stand-in keeps assertions about registration structure
   * readable; a real fake registry is passed when copy is under test.
   */
  readonly locale?: DshClient.Locale
}

function createClientContext(sessions: Record<string, { cwd?: string }> = {}, options: ClientContextOptions = {}) {
  const contributions: CapturedRegistration[] = []
  const dictionaries = new Map<string, { zh: Record<string, string>; en: Record<string, string> }>()
  const menus: DshClient.ContextMenuDefinition<never>[] = []
  const notifications: { message: string; success?: boolean }[] = []
  const effects: DshClient.Disposer[] = []
  const ctx: DshClient.Context = {
    effect(execute) {
      const dispose = execute()
      effects.push(dispose)
      return dispose
    },
    locale: options.locale ?? {
      register(namespace, dict) {
        dictionaries.set(namespace, dict)
        return () => {
          dictionaries.delete(namespace)
        }
      },
      bind: () => (key) => key,
    },
    slots: {
      inject(_name, callback) {
        return ctx.effect(() => callback())
      },
      register(options: DshClient.SlotRegistrationOptions, component: unknown) {
        const entry: CapturedRegistration = { options, component }
        contributions.push(entry)
        return () => {
          const index = contributions.indexOf(entry)
          if (index >= 0) contributions.splice(index, 1)
        }
      },
    },
    contextMenus: {
      register(definition) {
        menus.push(definition)
        return () => {
          const index = menus.indexOf(definition)
          if (index >= 0) menus.splice(index, 1)
        }
      },
      open: () => {},
      notify(message, success) {
        notifications.push(success === undefined ? { message } : { message, success })
      },
    },
    sessions: {
      list: {
        getSnapshot: () => ({ byId: sessions }),
      },
    },
    get settingsNavigation(): DshClient.SettingsNavigation | undefined {
      if (options.throwingSettingsNavigation === true) {
        throw new Error('Service "settingsNavigation" not found')
      }
      return undefined
    },
  }
  return {
    ctx,
    contributions,
    dictionaries,
    menus,
    notifications,
    disposeAll() {
      while (effects.length > 0) effects.pop()?.()
    },
  }
}

function first<T>(items: readonly T[]): T {
  const item = items[0]
  if (item === undefined) throw new Error('expected one item')
  return item
}

/** Load the bundle and run its `apply` on a recording fake context. */
function applied() {
  const exports = first(loadClientBundle()).factory(fakeRequire) as {
    apply: (ctx: DshClient.Context) => void
  }
  const recording = createClientContext()
  exports.apply(recording.ctx)
  return { exports, ...recording }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('client loader bundle', () => {
  it('registers one factory under the package module id and exposes { inject, apply }', () => {
    const registrations = loadClientBundle()
    expect(registrations).toHaveLength(1)

    const registration = first(registrations)
    expect(registration.id).toBe(MODULE_ID)

    const exports = registration.factory(fakeRequire) as {
      inject?: string[]
      apply?: unknown
    }
    expect(exports.inject).toEqual(expect.arrayContaining(['slots', 'locale', 'contextMenus', 'sessions']))
    expect(typeof exports.apply).toBe('function')
  })

  it('registers the four entry surfaces, the settings section, the failure overlay, and the keyed menu icon', () => {
    const { contributions, dictionaries } = applied()

    expect(contributions.map((entry) => entry.options.name).sort()).toEqual([
      ICON_SLOT,
      HERO_OPTIONS,
      HEADER_ACTIONS,
      SETTINGS_SECTION,
      OVERLAY_SLOT,
    ])

    const settings = contributions.find((entry) => entry.options.name === SETTINGS_SECTION)
    expect(settings?.options).toMatchObject({ name: SETTINGS_SECTION, id: MODULE_ID, locale: NS })
    expect(typeof settings?.options.label).toBe('function')
    const label = settings?.options.label as () => string
    expect(label()).toEqual(expect.any(String))
    expect(label()).not.toBe('')
    expect(typeof settings?.component).toBe('function')

    const overlay = contributions.find((entry) => entry.options.name === OVERLAY_SLOT)
    expect(overlay?.options).toEqual({ name: OVERLAY_SLOT, id: 'dsh-openers.failure', locale: NS })
    expect(typeof overlay?.component).toBe('function')

    for (const name of [HEADER_ACTIONS, HERO_OPTIONS]) {
      const slot = contributions.find((entry) => entry.options.name === name)
      expect(slot?.options).toEqual({ name, id: MODULE_ID, order: 30, locale: NS })
      expect(typeof slot?.component).toBe('function')
    }

    const icon = contributions.find((entry) => entry.options.name === ICON_SLOT)
    expect(icon?.options).toEqual({ name: ICON_SLOT, key: 'dsh-openers.opener' })
    expect(typeof icon?.component).toBe('function')

    const dictionary = dictionaries.get(NS)
    expect(dictionary).toBeDefined()
    if (dictionary === undefined) throw new Error('dictionary was not registered')
    expect(Object.keys(dictionary.zh).sort()).toEqual(Object.keys(dictionary.en).sort())
    for (const key of ['header.openWith', 'menu.openWith', 'entries.title', 'config.reload', 'failure.dismiss']) {
      expect(dictionary.zh[key]).toEqual(expect.any(String))
      expect(dictionary.en[key]).toEqual(expect.any(String))
    }
  })

  it('registers the session-header, workspace, and openers menu targets but never the session row', () => {
    const { menus } = applied()

    expect(menus.map((menu) => menu.id).sort()).toEqual([
      'dsh-openers.openers',
      'dsh-openers.session-header',
      'dsh-openers.workspace-row',
    ])
    expect(menus.map((menu) => menu.target).sort()).toEqual([OPENERS_TARGET, SESSION_HEADER_TARGET, WORKSPACE_TARGET])
    expect(menus.map((menu) => menu.target)).not.toContain('session')
    expect(menus.some((menu) => menu.target === 'sessionHeader' && menu.id === 'dsh-openers.session-header')).toBe(true)
    expect(menus.some((menu) => menu.target === 'workspace' && menu.id === 'dsh-openers.workspace-row')).toBe(true)

    // The workspace row entry sorts first, ahead of the host's rename (100), open-in-app (200), and
    // delete (300), and of anything left at the 0 default; the session header keeps its own tail
    // position (export 100, feedback 600).
    expect(menus.find((menu) => menu.id === 'dsh-openers.workspace-row')?.order).toBe(-1)
    expect(menus.find((menu) => menu.id === 'dsh-openers.session-header')?.order).toBe(510)
  })

  it('unregisters every contribution when the plugin effects are disposed', () => {
    const { contributions, dictionaries, menus, disposeAll } = applied()
    expect(contributions).toHaveLength(5)
    expect(dictionaries.size).toBe(1)
    expect(menus).toHaveLength(3)

    disposeAll()
    expect(contributions).toHaveLength(0)
    expect(dictionaries.size).toBe(0)
    expect(menus).toHaveLength(0)
  })

  it('resolves one config-error row from every menu when the config read failed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              code: 'config-invalid',
              message: 'the opener config is not valid JSON',
              details: { configPath: 'C:\\demo\\settings.json' },
            }),
            { status: 500, headers: { 'content-type': 'application/json' } },
          ),
      ),
    )
    const exports = first(loadClientBundle()).factory(fakeRequire) as {
      apply: (ctx: DshClient.Context) => void
    }
    const recording = createClientContext({ s1: { cwd: 'C:\\work\\project' } })
    exports.apply(recording.ctx)

    const sessionHeader = recording.menus.find((menu) => menu.target === SESSION_HEADER_TARGET)
    const workspace = recording.menus.find((menu) => menu.target === WORKSPACE_TARGET)
    const openers = recording.menus.find((menu) => menu.target === OPENERS_TARGET)
    if (sessionHeader === undefined || workspace === undefined || openers === undefined) {
      throw new Error('context menus were not registered')
    }
    const resolve = (menu: DshClient.ContextMenuDefinition<never>, value: Record<string, string>) =>
      Promise.resolve(
        (
          menu.resolve as unknown as (
            value: Record<string, string>,
          ) => readonly DshClient.ContextMenuAction[] | Promise<readonly DshClient.ContextMenuAction[]>
        )(value),
      )

    for (const rows of [
      await resolve(sessionHeader, { sessionId: 's1' }),
      await resolve(workspace, { path: 'C:\\work\\project' }),
      await resolve(openers, { path: 'C:\\work\\project' }),
    ]) {
      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ id: 'dsh-openers.config-error', label: 'menu.configError' })
      expect(rows[0]?.children).toBeUndefined()
    }
    recording.disposeAll()
  })

  it('keeps the config-error row runnable when the optional settings service throws', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              code: 'config-invalid',
              message: 'the opener config is not valid JSON',
              details: { configPath: 'C:\\demo\\settings.json' },
            }),
            { status: 500, headers: { 'content-type': 'application/json' } },
          ),
      ),
    )
    const exports = first(loadClientBundle()).factory(fakeRequire) as {
      apply: (ctx: DshClient.Context) => void
    }
    const recording = createClientContext({ s1: { cwd: 'C:\\work\\project' } }, { throwingSettingsNavigation: true })
    exports.apply(recording.ctx)

    const sessionHeader = recording.menus.find((menu) => menu.target === SESSION_HEADER_TARGET)
    if (sessionHeader === undefined) throw new Error('session header menu was not registered')
    const rows = await Promise.resolve(
      (
        sessionHeader.resolve as unknown as (
          value: Record<string, string>,
        ) => readonly DshClient.ContextMenuAction[] | Promise<readonly DshClient.ContextMenuAction[]>
      )({ sessionId: 's1' }),
    )
    expect(rows).toHaveLength(1)
    const run = rows[0]?.run
    expect(run).toBeDefined()

    expect(() => run?.()).not.toThrow()
    expect(recording.notifications).toEqual([{ message: 'menu.configErrorExplanation', success: false }])
    recording.disposeAll()
  })

  it('resolves the two context menus from the captured target and the live view', async () => {
    const view = {
      revision: 1,
      configPath: 'C:\\home\\.dsh\\plugins\\dsh-openers\\settings.json',
      platform: 'windows',
      entries: { headerButton: 'flat', heroButton: 'flat', sessionHeader: 'flat', workspaceRow: 'menu' },
      openers: [
        {
          id: 'vscode',
          name: 'VS Code',
          exe: 'C:\\apps\\Code.exe',
          args: ['{path}'],
          icon: null,
          enabled: true,
          available: true,
        },
      ],
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url === '/dsh-openers/config'
          ? new Response(JSON.stringify(view), { status: 200, headers: { 'content-type': 'application/json' } })
          : new Response('{}', { status: 404 }),
      ),
    )
    const exports = first(loadClientBundle()).factory(fakeRequire) as {
      apply: (ctx: DshClient.Context) => void
    }
    const recording = createClientContext({ s1: { cwd: 'C:\\work\\project' } })
    exports.apply(recording.ctx)

    const sessionHeader = recording.menus.find((menu) => menu.target === SESSION_HEADER_TARGET)
    const workspace = recording.menus.find((menu) => menu.target === WORKSPACE_TARGET)
    if (sessionHeader === undefined || workspace === undefined) throw new Error('context menus were not registered')
    const resolve = (menu: DshClient.ContextMenuDefinition<never>, value: Record<string, string>) =>
      Promise.resolve(
        (
          menu.resolve as unknown as (
            value: Record<string, string>,
          ) => readonly DshClient.ContextMenuAction[] | Promise<readonly DshClient.ContextMenuAction[]>
        )(value),
      )

    const sessionRows = await resolve(sessionHeader, { sessionId: 's1' })
    expect(sessionRows.map((row) => row.label)).toEqual(['VS Code'])

    const workspaceRows = await resolve(workspace, { path: 'C:\\work\\project' })
    expect(workspaceRows).toHaveLength(1)
    expect(workspaceRows[0]?.label).toBe('menu.openWith')
    expect(workspaceRows[0]?.children?.map((row) => row.label)).toEqual(['VS Code'])

    expect(await resolve(sessionHeader, { sessionId: 'missing' })).toEqual([])
    recording.disposeAll()
  })

  it('re-localizes the settings label and menu rows after a language switch, without reloading', async () => {
    const view = {
      revision: 1,
      configPath: 'C:\\home\\.dsh\\plugins\\dsh-openers\\settings.json',
      platform: 'windows',
      entries: { headerButton: 'flat', heroButton: 'flat', sessionHeader: 'flat', workspaceRow: 'menu' },
      openers: [
        {
          id: 'vscode',
          name: 'VS Code',
          exe: 'C:\\apps\\Code.exe',
          args: ['{path}'],
          icon: null,
          enabled: true,
          available: true,
        },
      ],
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url === '/dsh-openers/config'
          ? new Response(JSON.stringify(view), { status: 200, headers: { 'content-type': 'application/json' } })
          : new Response('{}', { status: 404 }),
      ),
    )
    const exports = first(loadClientBundle()).factory(fakeRequire) as {
      apply: (ctx: DshClient.Context) => void
    }
    const locale = createFakeLocaleRegistry('en')
    const recording = createClientContext({ s1: { cwd: 'C:\\work\\project' } }, { locale: locale.api })
    exports.apply(recording.ctx)

    const settings = recording.contributions.find((entry) => entry.options.name === SETTINGS_SECTION)
    const workspace = recording.menus.find((menu) => menu.target === WORKSPACE_TARGET)
    if (settings === undefined || workspace === undefined)
      throw new Error('settings section or menu was not registered')
    const label = settings.options.label as () => string
    const resolve = (value: Record<string, string>) =>
      Promise.resolve(
        (
          workspace.resolve as unknown as (
            value: Record<string, string>,
          ) => readonly DshClient.ContextMenuAction[] | Promise<readonly DshClient.ContextMenuAction[]>
        )(value),
      )

    expect(label()).toBe('Open with')
    expect((await resolve({ path: 'C:\\work\\project' }))[0]?.label).toBe('Open with')

    locale.setLanguage('zh')

    expect(label()).toBe('打开方式')
    expect((await resolve({ path: 'C:\\work\\project' }))[0]?.label).toBe('打开方式')
    recording.disposeAll()
  })
})
