import { describe, expect, it } from 'vitest'
import {
  openerIconMeta,
  openerIconSource,
  openerPreviewIconSource,
  resolveButtonEntry,
  resolveEntry,
  resolveMenuEntry,
  usableOpeners,
} from '../src/client/openers'
import type { DisplayMode, EntryKey, OpenerView } from '../src/shared/config'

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

describe('button entry mode resolution (R01.5, R01.6)', () => {
  it('renders one button per usable opener in flat mode', () => {
    const vscode = openerView('vscode')
    const terminal = openerView('terminal')

    expect(resolveButtonEntry('flat', [vscode, terminal])).toEqual({ kind: 'flat', openers: [vscode, terminal] })
  })

  it('renders one localized open button in menu mode', () => {
    expect(resolveButtonEntry('menu', [openerView('vscode')])).toEqual({ kind: 'menu' })
  })

  it('contributes nothing in hidden mode even when openers are usable', () => {
    expect(resolveButtonEntry('hidden', [openerView('vscode')])).toEqual({ kind: 'none' })
  })

  it('never renders a disabled or unavailable opener', () => {
    const view = [
      openerView('vscode'),
      openerView('fork', { enabled: false }),
      openerView('terminal', { available: false }),
    ]

    expect(resolveButtonEntry('flat', view)).toEqual({ kind: 'flat', openers: [openerView('vscode')] })
    expect(resolveButtonEntry('menu', view)).toEqual({ kind: 'menu' })
  })

  it('contributes nothing in either visible mode when no opener is usable', () => {
    expect(resolveButtonEntry('flat', [openerView('fork', { enabled: false })])).toEqual({ kind: 'none' })
    expect(resolveButtonEntry('menu', [])).toEqual({ kind: 'none' })
  })

  it('keeps the document order and drops only the disabled and unavailable openers', () => {
    const zulu = openerView('zulu')
    const alpha = openerView('alpha')
    const mike = openerView('mike')
    const bravo = openerView('bravo')

    const usable = usableOpeners([zulu, { ...alpha, enabled: false }, mike, { ...bravo, available: false }])

    expect(usable).toEqual([zulu, mike])
    expect(usable.map((opener) => opener.id)).toEqual(['zulu', 'mike'])
  })
})

describe('menu entry mode resolution (R01.5, R01.6)', () => {
  it('lists the openers directly in flat mode', () => {
    const vscode = openerView('vscode')
    const terminal = openerView('terminal')

    expect(resolveMenuEntry('flat', [vscode, terminal])).toEqual({ kind: 'flat', openers: [vscode, terminal] })
  })

  it('collects the openers under one localized parent in menu mode', () => {
    const vscode = openerView('vscode')

    expect(resolveMenuEntry('menu', [vscode])).toEqual({ kind: 'menu', openers: [vscode] })
  })

  it('contributes neither rows nor a parent without a usable opener', () => {
    expect(resolveMenuEntry('flat', [openerView('fork', { enabled: false })])).toEqual({ kind: 'none' })
    expect(resolveMenuEntry('menu', [openerView('code', { available: false })])).toEqual({ kind: 'none' })
    expect(resolveMenuEntry('menu', [])).toEqual({ kind: 'none' })
  })

  it('never lists a disabled or unavailable opener', () => {
    const view = [
      openerView('vscode'),
      openerView('fork', { enabled: false }),
      openerView('terminal', { available: false }),
    ]

    expect(resolveMenuEntry('flat', view)).toEqual({ kind: 'flat', openers: [openerView('vscode')] })
    expect(resolveMenuEntry('menu', view)).toEqual({ kind: 'menu', openers: [openerView('vscode')] })
  })

  it('contributes nothing in hidden mode even when openers are usable', () => {
    expect(resolveMenuEntry('hidden', [openerView('vscode')])).toEqual({ kind: 'none' })
  })
})

describe('four entries × three display modes (R01.5, R01.6)', () => {
  const openers = [openerView('vscode'), openerView('terminal')]

  const BUTTON_EXPECTATIONS: Record<DisplayMode, { kind: string; openers?: readonly OpenerView[] }> = {
    hidden: { kind: 'none' },
    flat: { kind: 'buttons', openers },
    menu: { kind: 'trigger' },
  }

  const MENU_EXPECTATIONS: Record<DisplayMode, { kind: string; openers?: readonly OpenerView[] }> = {
    hidden: { kind: 'none' },
    flat: { kind: 'rows', openers },
    menu: { kind: 'submenu', openers },
  }

  const BUTTON_ENTRIES: readonly EntryKey[] = ['headerButton', 'heroButton']
  const MENU_ENTRIES: readonly EntryKey[] = ['sessionHeader', 'workspaceRow']

  it.each(
    BUTTON_ENTRIES.flatMap((entry) =>
      (Object.keys(BUTTON_EXPECTATIONS) as DisplayMode[]).map((mode) => [entry, mode] as const),
    ),
  )('resolves button entry %s in %s mode', (entry, mode) => {
    expect(resolveEntry(entry, mode, openers)).toEqual(BUTTON_EXPECTATIONS[mode])
  })

  it.each(
    MENU_ENTRIES.flatMap((entry) =>
      (Object.keys(MENU_EXPECTATIONS) as DisplayMode[]).map((mode) => [entry, mode] as const),
    ),
  )('resolves menu entry %s in %s mode', (entry, mode) => {
    expect(resolveEntry(entry, mode, openers)).toEqual(MENU_EXPECTATIONS[mode])
  })

  it.each<EntryKey>(['headerButton', 'heroButton', 'sessionHeader', 'workspaceRow'])(
    'contributes nothing from %s when no opener is usable',
    (entry) => {
      const view = [openerView('fork', { enabled: false }), openerView('code', { available: false })]
      for (const mode of ['hidden', 'flat', 'menu'] as const) {
        expect(resolveEntry(entry, mode, view)).toEqual({ kind: 'none' })
      }
    },
  )

  it('keeps the configured opener order in flat buttons and flat rows', () => {
    const view = [openerView('terminal'), openerView('vscode')]

    expect(resolveEntry('headerButton', 'flat', view)).toEqual({ kind: 'buttons', openers: view })
    expect(resolveEntry('workspaceRow', 'flat', view)).toEqual({ kind: 'rows', openers: view })
  })
})

describe('opener icon source (R01.12)', () => {
  it('points every opener at the Host icon URL, custom icon or not', () => {
    expect(openerIconSource({ id: 'vscode' }, 7)).toEqual({ kind: 'image', url: '/dsh-openers/icon/vscode?v=7' })
  })

  it('encodes the opener id in the Host URL', () => {
    expect(openerIconSource({ id: 'my app/one' }, 3)).toEqual({
      kind: 'image',
      url: '/dsh-openers/icon/my%20app%2Fone?v=3',
    })
  })

  it('changes the URL with the config revision, so a changed icon is refetched', () => {
    expect(openerIconSource({ id: 'vscode' }, 4)).not.toEqual(openerIconSource({ id: 'vscode' }, 5))
  })

  it('always names the keyed context-menu icon with its Host image URL', () => {
    expect(openerIconMeta({ id: 'vscode' }, 12)).toEqual({
      key: 'dsh-openers.opener',
      src: '/dsh-openers/icon/vscode?v=12',
    })
  })
})

describe('form icon preview source (R01.12)', () => {
  it('uses the generic glyph until the exe field names something', () => {
    expect(openerPreviewIconSource({ exe: '', icon: '' })).toEqual({ kind: 'generic' })
    expect(openerPreviewIconSource({ exe: '   ', icon: 'C:\\icons\\code.png' })).toEqual({ kind: 'generic' })
  })

  it('builds the preview URL from the trimmed exe input', () => {
    expect(openerPreviewIconSource({ exe: ' C:\\apps\\Code.exe ', icon: '' })).toEqual({
      kind: 'image',
      url: '/dsh-openers/icon-preview?exe=C%3A%5Capps%5CCode.exe',
    })
  })

  it('adds the icon query only when an icon is entered', () => {
    expect(openerPreviewIconSource({ exe: 'C:\\apps\\Code.exe', icon: ' C:\\icons\\code.svg ' })).toEqual({
      kind: 'image',
      url: '/dsh-openers/icon-preview?exe=C%3A%5Capps%5CCode.exe&icon=C%3A%5Cicons%5Ccode.svg',
    })
  })

  it('strips surrounding quotes from both previewed paths', () => {
    expect(openerPreviewIconSource({ exe: '"C:\\apps\\Code.exe"', icon: "'C:\\icons\\code.png'" })).toEqual({
      kind: 'image',
      url: '/dsh-openers/icon-preview?exe=C%3A%5Capps%5CCode.exe&icon=C%3A%5Cicons%5Ccode.png',
    })
  })
})
