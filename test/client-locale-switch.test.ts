/**
 * Language switching (R01.19): the components and the menu resolvers translate
 * through `ctx.locale.bind('dsh-openers')`, a function whose identity is stable
 * but whose copy follows the active language at call time. This test drives a
 * fake registry with the real dictionaries to prove that switching the language
 * changes every translated surface without re-registering or reloading.
 */
import { describe, expect, it } from 'vitest'
import { configErrorNotice } from '../src/client/config-error'
import { describeFailure } from '../src/client/failure-copy'
import { en, zh } from '../src/client/locales'
import { menuEntryActions } from '../src/client/menu-rows'
import type { OpenerView } from '../src/shared/config'
import { createFakeLocaleRegistry } from './support/locale'

/** Locale namespace the plugin registers (R01.19). */
const NS = 'dsh-openers'

/** The directory every menu row launches against. */
const DIRECTORY = 'C:\\work\\project'

/** One usable opener, complete enough for a menu presentation. */
const OPENER: OpenerView = {
  id: 'vscode',
  name: 'VS Code',
  exe: 'C:\\apps\\Code.exe',
  args: ['{path}'],
  icon: null,
  enabled: true,
  available: true,
}

/** A registry holding the real dictionaries of the plugin namespace. */
function localized() {
  const locale = createFakeLocaleRegistry('en')
  locale.api.register(NS, { zh, en })
  return locale
}

describe('locale registry contract (R01.19)', () => {
  it('registers both baseline dictionaries in the plugin namespace', () => {
    const locale = localized()

    expect(locale.registered(NS)).toEqual({ zh, en })
    expect(locale.language()).toBe('en')
  })

  it('keeps one stable translate function per namespace while the language switches', () => {
    const locale = localized()
    const t = locale.api.bind(NS)

    locale.setLanguage('zh')

    expect(locale.api.bind(NS)).toBe(t)
  })

  it('falls back to the key for a missing entry', () => {
    const t = localized().api.bind(NS)

    expect(t('no.such.key')).toBe('no.such.key')
  })
})

describe('switching the active language (R01.19)', () => {
  it('returns the other language from the same bound function, without reloading', () => {
    const locale = localized()
    const t = locale.api.bind(NS)

    expect(t('header.open')).toBe('Open')
    expect(t('failure.title')).toBe('Launch failed')

    locale.setLanguage('zh')

    expect(t('header.open')).toBe('打开')
    expect(t('failure.title')).toBe('启动失败')

    locale.setLanguage('en')

    expect(t('header.open')).toBe('Open')
  })

  it('keeps named placeholders intact in both languages', () => {
    const locale = localized()
    const t = locale.api.bind(NS)

    for (const language of ['en', 'zh'] as const) {
      locale.setLanguage(language)
      expect(t('openers.toggle', { name: 'Fork' })).toContain('Fork')
      expect(t('openers.delete.message', { name: 'Fork' })).toContain('Fork')
      const issue = t('config.error.issue', { path: 'openers.0.exe', message: 'Expected string' })
      expect(issue).toContain('openers.0.exe')
      expect(issue).toContain('Expected string')
    }
  })

  it('re-localizes failure dialog copy for the failure currently shown', () => {
    const locale = localized()
    const t = locale.api.bind(NS)
    const report = { code: 'launch-failed', message: 'spawn ENOENT' }
    const facts = { openerName: 'VS Code', directory: DIRECTORY }

    expect(describeFailure(report, facts, t)).toMatchObject({
      title: 'Launch failed',
      type: 'The application could not be started',
    })

    locale.setLanguage('zh')

    expect(describeFailure(report, facts, t)).toMatchObject({ title: '启动失败', type: '应用无法启动' })
  })

  it('re-localizes the menu parent row a context menu builds when it opens', () => {
    const locale = localized()
    const t = locale.api.bind(NS)
    const presentation = { kind: 'submenu' as const, openers: [OPENER] }

    expect(menuEntryActions(presentation, DIRECTORY, 1, t)[0]?.label).toBe('Open with dsh-openers')

    locale.setLanguage('zh')

    expect(menuEntryActions(presentation, DIRECTORY, 1, t)[0]?.label).toBe('用 dsh-openers 打开')
  })

  it('re-localizes the inline config-error notice on the settings page', () => {
    const locale = localized()
    const t = locale.api.bind(NS)
    const state = {
      status: 'error' as const,
      error: { code: 'config-version-unsupported', message: 'config version 2', configPath: 'C:\\demo\\settings.json' },
    }

    expect(configErrorNotice(state, t)?.headline).toBe('The config file version is not supported. Use version 1.')

    locale.setLanguage('zh')

    expect(configErrorNotice(state, t)?.headline).toBe('配置文件版本不受支持。请使用 version 1。')
  })
})
