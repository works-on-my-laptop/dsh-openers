import { describe, expect, it } from 'vitest'
import {
  argsIgnoredForBundle,
  argsToText,
  describeOpenerFailure,
  emptyOpenerForm,
  openerFormValues,
  openerInputOf,
  textToArgs,
} from '../src/client/opener-form'
import type { OpenerView } from '../src/shared/config'

const t = (key: string): string => key

function openerView(overrides: Partial<OpenerView> = {}): OpenerView {
  return {
    id: 'vscode',
    name: 'VS Code',
    exe: 'C:\\apps\\Code.exe',
    args: ['{path}'],
    icon: null,
    enabled: true,
    available: true,
    ...overrides,
  }
}

describe('opener form conversion (R01.9, R01.10)', () => {
  it('starts a new opener enabled with empty fields', () => {
    expect(emptyOpenerForm()).toEqual({ name: '', exe: '', argsText: '', icon: '', enabled: true })
  })

  it('reads args one per line and preserves the {path} token verbatim', () => {
    expect(argsToText(['{path}', '--reuse-window'])).toBe('{path}\n--reuse-window')
  })

  it('drops blank argument lines and keeps every other line', () => {
    expect(textToArgs('  {path}  \n\n--reuse-window\r\n   \n--wait')).toEqual(['{path}', '--reuse-window', '--wait'])
    expect(textToArgs('')).toEqual([])
  })

  it('loads an existing opener into form values', () => {
    expect(openerFormValues(openerView({ icon: 'C:\\icons\\code.png', enabled: false }))).toEqual({
      name: 'VS Code',
      exe: 'C:\\apps\\Code.exe',
      argsText: '{path}',
      icon: 'C:\\icons\\code.png',
      enabled: false,
    })
  })

  it('builds a trimmed input and turns a blank icon into null', () => {
    expect(
      openerInputOf({
        name: '  VS Code  ',
        exe: '  C:\\apps\\Code.exe  ',
        argsText: '\n{path}\n\n',
        icon: '   ',
        enabled: true,
      }),
    ).toEqual({ name: 'VS Code', exe: 'C:\\apps\\Code.exe', args: ['{path}'], icon: null, enabled: true })
    expect(
      openerInputOf({
        name: 'Code',
        exe: 'C:\\apps\\Code.exe',
        argsText: '',
        icon: ' C:\\icons\\code.svg ',
        enabled: false,
      }),
    ).toEqual({ name: 'Code', exe: 'C:\\apps\\Code.exe', args: [], icon: 'C:\\icons\\code.svg', enabled: false })
  })

  it('strips one matching pair of quotes before sending a path', () => {
    expect(
      openerInputOf({
        name: 'Code',
        exe: '"C:\\apps\\Code.exe"',
        argsText: '',
        icon: "'C:\\icons\\code.png'",
        enabled: true,
      }),
    ).toEqual({ name: 'Code', exe: 'C:\\apps\\Code.exe', args: [], icon: 'C:\\icons\\code.png', enabled: true })
  })
})

describe('bundle argument warning (R03.5)', () => {
  it('warns only for a macOS .app target with a non-empty template', () => {
    expect(argsIgnoredForBundle({ exe: '/Applications/Code.app', argsText: '{path}' }, 'darwin')).toBe(true)
    expect(argsIgnoredForBundle({ exe: '"/Applications/Code.app"', argsText: '--wait' }, 'darwin')).toBe(true)
    expect(argsIgnoredForBundle({ exe: '/Applications/Code.app', argsText: '' }, 'darwin')).toBe(false)
    expect(argsIgnoredForBundle({ exe: '/usr/local/bin/code', argsText: '{path}' }, 'darwin')).toBe(false)
  })

  it('never warns on a platform that does not launch .app bundles through open -a', () => {
    expect(argsIgnoredForBundle({ exe: 'C:\\apps\\Code.app', argsText: '{path}' }, 'windows')).toBe(false)
    expect(argsIgnoredForBundle({ exe: '/Applications/Code.app', argsText: '{path}' }, 'linux')).toBe(false)
    expect(argsIgnoredForBundle({ exe: '/Applications/Code.app', argsText: '{path}' }, 'unsupported')).toBe(false)
  })
})

describe('opener failure translation (R01.10, R01.19)', () => {
  it('maps a Host field and reason onto the matching form field', () => {
    expect(
      describeOpenerFailure({ code: 'invalid-opener', details: { field: 'name', reason: 'duplicate' } }, t),
    ).toEqual({ field: { field: 'name', message: 'openers.error.reason.duplicate' } })

    expect(
      describeOpenerFailure({ code: 'invalid-opener', details: { field: 'icon', reason: 'unsupported-extension' } }, t),
    ).toEqual({
      field: { field: 'icon', message: 'openers.error.reason.unsupported-extension' },
    })
  })

  it('falls back to a generic form message for an unknown reason, field, or shape', () => {
    expect(
      describeOpenerFailure({ code: 'invalid-opener', details: { field: 'name', reason: 'invented' } }, t),
    ).toEqual({ form: 'openers.error.generic' })
    expect(describeOpenerFailure({ code: 'invalid-opener', details: { field: 'brand', reason: 'empty' } }, t)).toEqual({
      form: 'openers.error.generic',
    })
    expect(describeOpenerFailure({ code: 'invalid-opener' }, t)).toEqual({ form: 'openers.error.generic' })
  })

  it('shows a clear inline message for a revision conflict', () => {
    expect(describeOpenerFailure({ code: 'revision-conflict', details: { revision: 9 } }, t)).toEqual({
      form: 'openers.error.conflict',
    })
  })

  it('falls back to a generic form message for any other Host failure', () => {
    expect(describeOpenerFailure({ code: 'opener-not-found' }, t)).toEqual({ form: 'openers.error.generic' })
    expect(describeOpenerFailure({ code: 'request-failed' }, t)).toEqual({ form: 'openers.error.generic' })
  })
})
