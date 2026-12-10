import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  configErrorExplanation,
  configErrorNotice,
  optionalSettingsNavigation,
  runConfigErrorAction,
} from '../src/client/config-error'
import { getConfigState, loadConfig, resetConfigStore } from '../src/client/config-store'
import { getFailureState, resetFailureStore } from '../src/client/failure-store'
import { CONFIG_ERROR_ROW_ID, menuActionsForState, popupActionsForState } from '../src/client/menu-rows'
import type { ConfigView } from '../src/shared/config'

const COPY: Record<string, string> = {
  'config.error': 'Could not read the config file.',
  'config.error.invalid': 'The config file is invalid (bad JSON or fields). Fix it, then reload.',
  'config.error.unsupported': 'The config file version is not supported. Use version 1.',
  'config.error.issue': '{path}: {message}',
  'config.error.issueMessage': '{message}',
  'menu.configError': 'Config error',
  'menu.configErrorExplanation':
    'Openers cannot be shown because the config file could not be read. {message} Config file: {path}',
  'menu.configErrorUnavailable': 'Openers cannot be shown because the config could not be read.',
}

const translate: DshClient.Translate = (key, params = {}) => {
  const template = COPY[key]
  if (template === undefined) return key
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params[name] ?? ''))
}

const CONFIG_PATH = 'C:\\demo\\.dsh\\plugins\\dsh-openers\\settings.json'
const DIRECTORY = 'C:\\work\\project'

const INVALID = {
  code: 'config-invalid',
  message: 'the opener config is not valid JSON',
  configPath: CONFIG_PATH,
  issues: [
    { path: 'openers.0.exe', message: 'Expected string, received number' },
    { path: 'entries.headerButton', message: 'Invalid enum value' },
  ],
}

function readyView(): ConfigView {
  return {
    revision: 2,
    configPath: CONFIG_PATH,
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
}

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

beforeEach(() => {
  resetConfigStore()
  resetFailureStore()
})

afterEach(() => {
  resetConfigStore()
  resetFailureStore()
  vi.unstubAllGlobals()
})

describe('inline config-error notice (R01.15)', () => {
  it('shows the localized headline, the config path, and every issue it was given', () => {
    const notice = configErrorNotice({ status: 'error', error: INVALID }, translate)

    expect(notice).toEqual({
      headline: 'The config file is invalid (bad JSON or fields). Fix it, then reload.',
      path: CONFIG_PATH,
      issues: ['openers.0.exe: Expected string, received number', 'entries.headerButton: Invalid enum value'],
    })
  })

  it('separates an unsupported version from an invalid document', () => {
    const notice = configErrorNotice(
      { status: 'error', error: { code: 'config-version-unsupported', message: 'version 2', configPath: CONFIG_PATH } },
      translate,
    )

    expect(notice?.headline).toContain('version is not supported')
    expect(notice?.issues).toEqual([])
  })

  it('keeps the path even when the Host reported no issue list', () => {
    const notice = configErrorNotice(
      { status: 'error', error: { code: 'config-invalid', message: 'unreadable', configPath: CONFIG_PATH } },
      translate,
    )

    expect(notice).toMatchObject({ path: CONFIG_PATH, issues: [] })
  })

  it('shows nothing while the store is healthy', () => {
    expect(configErrorNotice({ status: 'ready', view: readyView() }, translate)).toBeUndefined()
    expect(configErrorNotice({ status: 'idle' }, translate)).toBeUndefined()
  })
})

describe('config-error row explanation (R01.15)', () => {
  it('explains the failure in the current language, naming the file', () => {
    const explanation = configErrorExplanation(INVALID, translate)

    expect(explanation).toContain('The config file is invalid')
    expect(explanation).toContain(CONFIG_PATH)
  })

  it('falls back to the generic explanation when the Host reported no path', () => {
    expect(configErrorExplanation({ code: 'request-failed', message: 'Failed to fetch' }, translate)).toBe(
      'Openers cannot be shown because the config could not be read.',
    )
  })

  it('opens Settings instead of explaining when the runtime exposes that navigation', () => {
    const openSettings = vi.fn()
    const explain = vi.fn()

    runConfigErrorAction(INVALID, translate, { openSettings, explain })

    expect(openSettings).toHaveBeenCalledTimes(1)
    expect(explain).not.toHaveBeenCalled()
  })

  it('shows the explanation when Settings cannot be opened', () => {
    const explain = vi.fn()

    runConfigErrorAction(INVALID, translate, { explain })

    expect(explain).toHaveBeenCalledWith(expect.stringContaining(CONFIG_PATH))
  })

  it('falls back to the explanation when opening Settings throws', () => {
    const explain = vi.fn()

    runConfigErrorAction(INVALID, translate, {
      openSettings: () => {
        throw new Error('no settings panel in this composition')
      },
      explain,
    })

    expect(explain).toHaveBeenCalledWith(expect.stringContaining(CONFIG_PATH))
  })
})

describe('optional settings navigation lookup (R01.15)', () => {
  it('treats a throwing service lookup as absent instead of failing the row', () => {
    const ctx = {
      get settingsNavigation(): DshClient.SettingsNavigation {
        throw new Error('Service "settingsNavigation" not found')
      },
    }

    expect(optionalSettingsNavigation(ctx)).toBeUndefined()
  })

  it('returns the navigation when the runtime exposes one', () => {
    const navigation: DshClient.SettingsNavigation = { open: vi.fn() }

    expect(optionalSettingsNavigation({ settingsNavigation: navigation })).toBe(navigation)
  })

  it('treats an undefined service as absent', () => {
    expect(optionalSettingsNavigation({})).toBeUndefined()
  })
})

describe('config-error menu contribution (R01.15)', () => {
  const ERROR_STATE = { status: 'error' as const, error: INVALID }

  it.each(['sessionHeader', 'workspaceRow'] as const)(
    'contributes exactly one read-only config-error row to the %s menu',
    (entry) => {
      const rows = menuActionsForState(ERROR_STATE, entry, DIRECTORY, translate, () => {})

      expect(rows).toHaveLength(1)
      expect(rows[0]).toMatchObject({ id: CONFIG_ERROR_ROW_ID, label: 'Config error' })
      expect(rows[0]?.children).toBeUndefined()
    },
  )

  it('never renders opener rows from an invalid document', () => {
    const corrupt = readyView()
    const corruptView = {
      ...corrupt,
      openers: corrupt.openers.map((opener) => ({ ...opener, name: 'Should not render' })),
    }

    const rows = menuActionsForState(
      { status: 'error', error: INVALID, view: corruptView },
      'sessionHeader',
      DIRECTORY,
      translate,
      () => {},
    )

    expect(rows.map((row) => row.label)).toEqual(['Config error'])
  })

  it('keeps the entry popup empty of openers while the store is in error', () => {
    const rows = popupActionsForState(ERROR_STATE, DIRECTORY, translate, () => {})

    expect(rows.map((row) => row.label)).toEqual(['Config error'])
  })

  it('runs the explanation when the row is selected', () => {
    const explain = vi.fn()
    const rows = menuActionsForState(ERROR_STATE, 'workspaceRow', DIRECTORY, translate, explain)

    rows[0]?.run?.()

    expect(explain).toHaveBeenCalledTimes(1)
  })

  it('keeps the ordinary opener rows while the store is healthy', () => {
    const state = { status: 'ready' as const, view: readyView() }

    expect(menuActionsForState(state, 'sessionHeader', DIRECTORY, translate, () => {}).map((row) => row.label)).toEqual(
      ['VS Code'],
    )
    expect(popupActionsForState(state, DIRECTORY, translate, () => {}).map((row) => row.label)).toEqual(['VS Code'])
  })

  it('contributes nothing when the target has no directory', () => {
    expect(menuActionsForState(ERROR_STATE, 'sessionHeader', undefined, translate, () => {})).toEqual([])
    expect(popupActionsForState(ERROR_STATE, '', translate, () => {})).toEqual([])
  })
})

describe('a config read failure never opens the failure dialog (R01.15)', () => {
  it('keeps the failure store empty while the config is invalid', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse(INVALID, 500)),
    )

    await loadConfig()

    expect(getConfigState()).toMatchObject({ status: 'error', error: { code: 'config-invalid' } })
    expect(getFailureState().current).toBeUndefined()
  })
})
