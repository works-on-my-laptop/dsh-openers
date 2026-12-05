import { describe, expect, it } from 'vitest'
import {
  describeFailure,
  type FailureFacts,
  type FailureReport,
  failureActionOf,
  failureTypeKey,
  rawFailureMessage,
} from '../src/client/failure-copy'

/** Copy the production dictionary supplies; the fake translate interpolates it. */
const COPY: Record<string, string> = {
  'failure.title': 'Launch failed',
  'failure.type.config-invalid': 'The configuration file is invalid',
  'failure.type.config-version-unsupported': 'The configuration version is not supported',
  'failure.type.opener-not-found': 'The opener no longer exists',
  'failure.type.opener-disabled': 'The opener is disabled',
  'failure.type.opener-unavailable': 'The executable is missing',
  'failure.type.path-not-absolute': 'The directory is not an absolute path',
  'failure.type.path-not-found': 'The directory does not exist',
  'failure.type.launch-failed': 'The application could not be started',
  'failure.type.unsupported': 'Not supported on this platform',
  'failure.type.request-failed': 'The Host could not be reached',
  'failure.type.config-not-found': 'The configuration file does not exist',
  'failure.type.open-config-failed': 'The configuration file could not be opened',
  'failure.type.unknown': 'Unknown error',
  'failure.copy.heading': 'dsh-openers failure',
  'failure.copy.type': 'Type: {type}',
  'failure.copy.opener': 'Opener: {name}',
  'failure.copy.directory': 'Directory: {path}',
  'failure.copy.error': 'Raw error: {message}',
  'failure.copy.code': 'Code: {code}',
}

/**
 * Translate with interpolation, so an assertion on composed text is readable
 * and doubles as the shape check for every placeholder the UI passes.
 */
const translate: DshClient.Translate = (key, params = {}) => {
  const template = COPY[key]
  if (template === undefined) return key
  return template.replace(/\{(\w+)\}/gu, (_match, name: string) => String(params[name] ?? ''))
}

const REPORT: FailureReport = { code: 'launch-failed', message: 'spawn ENOENT' }

const FACTS: FailureFacts = {
  openerName: 'VS Code',
  directory: 'C:\\work\\project',
}

describe('failure type localization (R01.19)', () => {
  it.each([
    ['config-invalid', 'failure.type.config-invalid'],
    ['config-version-unsupported', 'failure.type.config-version-unsupported'],
    ['opener-not-found', 'failure.type.opener-not-found'],
    ['opener-disabled', 'failure.type.opener-disabled'],
    ['opener-unavailable', 'failure.type.opener-unavailable'],
    ['path-not-absolute', 'failure.type.path-not-absolute'],
    ['path-not-found', 'failure.type.path-not-found'],
    ['launch-failed', 'failure.type.launch-failed'],
    ['unsupported', 'failure.type.unsupported'],
    ['request-failed', 'failure.type.request-failed'],
    ['config-not-found', 'failure.type.config-not-found'],
    ['open-config-failed', 'failure.type.open-config-failed'],
  ])('maps the Host code %s to its own dictionary key', (code, key) => {
    expect(failureTypeKey(code)).toBe(key)
  })

  it('falls back to the generic key for an unknown Host code', () => {
    expect(failureTypeKey('brand-new-host-code')).toBe('failure.type.unknown')
    expect(failureTypeKey('')).toBe('failure.type.unknown')
  })
})

describe('contextual failure action (R01.14)', () => {
  it.each([
    'config-invalid',
    'config-version-unsupported',
    'opener-not-found',
    'opener-disabled',
    'opener-unavailable',
  ])('offers opening the config file for the config-related code %s', (code) => {
    expect(failureActionOf(code, true)).toBe('open-config')
    expect(failureActionOf(code, false)).toBe('open-config')
  })

  it.each(['launch-failed', 'path-not-absolute', 'path-not-found', 'request-failed', 'open-config-failed'])(
    'offers a retry for the launch failure %s when one was captured',
    (code) => {
      expect(failureActionOf(code, true)).toBe('retry')
    },
  )

  it('offers no action when nothing can be retried', () => {
    expect(failureActionOf('launch-failed', false)).toBeUndefined()
    expect(failureActionOf('path-not-found', false)).toBeUndefined()
  })

  it('offers no action for an unsupported platform, which no retry can fix', () => {
    expect(failureActionOf('unsupported', true)).toBeUndefined()
  })

  it('offers a retry for an unknown failure when one was captured', () => {
    expect(failureActionOf('brand-new-host-code', true)).toBe('retry')
    expect(failureActionOf('brand-new-host-code', false)).toBeUndefined()
  })
})

describe('raw error detail (R01.14, R01.18)', () => {
  it('uses the Host message when the Host sent no technical reason', () => {
    expect(rawFailureMessage(REPORT)).toBe('spawn ENOENT')
  })

  it('prefers the technical reason the Host put in details', () => {
    expect(
      rawFailureMessage({
        code: 'launch-failed',
        message: 'could not launch VS Code',
        details: { reason: 'spawn EACCES' },
      }),
    ).toBe('spawn EACCES')
  })

  it('ignores a non-string reason instead of printing an object', () => {
    expect(rawFailureMessage({ code: 'launch-failed', message: 'boom', details: { reason: { nested: true } } })).toBe(
      'boom',
    )
  })
})

describe('failure copy composition (R01.14)', () => {
  it('describes a launch failure with its localized type, target, raw error, code, and retry', () => {
    const copy = describeFailure(REPORT, { ...FACTS, retry: () => {} }, translate)

    expect(copy).toMatchObject({
      title: 'Launch failed',
      type: 'The application could not be started',
      openerName: 'VS Code',
      directory: 'C:\\work\\project',
      rawError: 'spawn ENOENT',
      action: 'retry',
    })
    expect(copy.copyText).toBe(
      [
        'dsh-openers failure',
        'Type: The application could not be started',
        'Opener: VS Code',
        'Directory: C:\\work\\project',
        'Raw error: spawn ENOENT',
        'Code: launch-failed',
      ].join('\n'),
    )
  })

  it('reports a config-related failure as openable and omits the absent opener and directory', () => {
    const copy = describeFailure({ code: 'config-invalid', message: 'bad JSON' }, {}, translate)

    expect(copy).toMatchObject({
      type: 'The configuration file is invalid',
      rawError: 'bad JSON',
      action: 'open-config',
    })
    expect(copy.openerName).toBeUndefined()
    expect(copy.directory).toBeUndefined()
    expect(copy.copyText).toBe(
      [
        'dsh-openers failure',
        'Type: The configuration file is invalid',
        'Raw error: bad JSON',
        'Code: config-invalid',
      ].join('\n'),
    )
  })

  it('localizes an unknown Host code and still copies the raw facts', () => {
    const copy = describeFailure({ code: 'mystery', message: 'something odd' }, {}, translate)

    expect(copy.type).toBe('Unknown error')
    expect(copy.action).toBeUndefined()
    expect(copy.copyText).toContain('Type: Unknown error')
    expect(copy.copyText).toContain('Code: mystery')
  })
})
