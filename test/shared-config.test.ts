import { describe, expect, it } from 'vitest'
import type { ConfigDocument, Opener } from '../src/shared/config'
import {
  buildConfigView,
  CONFIG_VERSION,
  DEFAULT_ENTRIES,
  defaultConfigDocument,
  emptyConfigView,
} from '../src/shared/config'

const VSCODE: Opener = {
  id: 'vscode',
  name: 'VS Code',
  exe: 'C:\\apps\\Code.exe',
  args: ['{path}'],
  icon: null,
  enabled: true,
}

const DISABLED: Opener = {
  id: 'fork',
  name: 'Fork',
  exe: 'C:\\apps\\Fork.exe',
  args: [],
  icon: 'C:\\icons\\fork.png',
  enabled: false,
}

describe('default config document (R01.3)', () => {
  it('starts at version 1, revision 0, with the four default entry modes and no openers', () => {
    expect(defaultConfigDocument()).toEqual({
      version: CONFIG_VERSION,
      revision: 0,
      openers: [],
      entries: DEFAULT_ENTRIES,
    })
    expect(defaultConfigDocument().version).toBe(1)
  })

  it('builds the empty view from the config path, platform, and defaults', () => {
    expect(emptyConfigView('C:\\demo\\.dsh\\plugins\\dsh-openers\\settings.json', 'windows')).toEqual({
      revision: 0,
      configPath: 'C:\\demo\\.dsh\\plugins\\dsh-openers\\settings.json',
      platform: 'windows',
      entries: {
        headerButton: 'flat',
        heroButton: 'flat',
        sessionHeader: 'menu',
        workspaceRow: 'menu',
      },
      openers: [],
    })
  })
})

describe('config view availability (R01.11)', () => {
  it('marks each opener on its own and keeps disabled or unavailable openers in the view', () => {
    const document: ConfigDocument = {
      version: 1,
      revision: 7,
      openers: [VSCODE, DISABLED],
      entries: { ...DEFAULT_ENTRIES, headerButton: 'hidden' },
    }

    const view = buildConfigView(document, 'C:\\cfg\\settings.json', 'darwin', (opener) => opener.id === 'vscode')

    expect(view).toEqual({
      revision: 7,
      configPath: 'C:\\cfg\\settings.json',
      platform: 'darwin',
      entries: { ...DEFAULT_ENTRIES, headerButton: 'hidden' },
      openers: [
        { ...VSCODE, available: true },
        { ...DISABLED, available: false },
      ],
    })
  })
})
