/**
 * Error-code coverage (R01.18, R01.19): every code the Host can put on the
 * wire, plus the two the Client synthesizes, has localized copy in both
 * dictionaries, and the canonical list stays pinned to the Host source.
 *
 * The source audit reads the real emitters instead of trusting the list: a new
 * literal code in a route, repository, or icon failure makes this test fail
 * until the vocabulary and both dictionaries are updated. Codes that reach the
 * wire through a TypeScript union are imported as runtime constants, so those
 * unions are audited too.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import en from '../locale/en.json'
import zh from '../locale/zh.json'
import { failureTypeKey } from '../src/client/failure-copy'
import { CONFIG_FAILURE_CODES } from '../src/host/config-repository'
import { ICON_FAILURE_REASONS } from '../src/host/icons'
import { CLIENT_ERROR_CODES, HOST_ERROR_CODES } from '../src/shared/error-codes'

const root = process.cwd()

/** Every TypeScript file under `src/host`, so the audit follows new modules. */
function hostSources(): { path: string; text: string }[] {
  const files: { path: string; text: string }[] = []
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        walk(path)
      } else if (entry.name.endsWith('.ts')) {
        files.push({ path: relative(root, path), text: readFileSync(path, 'utf8') })
      }
    }
  }
  walk(join(root, 'src', 'host'))
  return files
}

/** Collect every code the Host source visibly emits. */
function emittedHostCodes(): string[] {
  const codes = new Set<string>(CONFIG_FAILURE_CODES)
  for (const reason of ICON_FAILURE_REASONS) codes.add(reason)
  for (const { text } of hostSources()) {
    // `sendError(res, status, 'code', …)` and `{ code: 'code', … }` bodies.
    for (const match of text.matchAll(/sendError\(\s*res\s*,\s*[^,]+,\s*'([^']+)'/gu)) {
      if (match[1] !== undefined) codes.add(match[1])
    }
    for (const match of text.matchAll(/\bcode:\s*'([^']+)'/gu)) {
      if (match[1] !== undefined) codes.add(match[1])
    }
    // The trust fence picks its code in a ternary: `code: rejection === 401 ? … : …`.
    for (const match of text.matchAll(/rejection\s*===\s*401\s*\?\s*'([^']+)'\s*:\s*'([^']+)'/gu)) {
      if (match[1] !== undefined) codes.add(match[1])
      if (match[2] !== undefined) codes.add(match[2])
    }
  }
  return [...codes].sort()
}

/** Every code that can reach a localized surface. */
const LOCALIZED_CODES = [...HOST_ERROR_CODES, ...CLIENT_ERROR_CODES]

/** The `failure.type.*` key set the dictionaries must carry. */
const REQUIRED_FAILURE_TYPE_KEYS = [
  ...LOCALIZED_CODES.map((code) => `failure.type.${code}`),
  'failure.type.unknown',
].sort()

describe('Host error-code vocabulary', () => {
  it('lists unique kebab-case codes and keeps the Client-only codes separate', () => {
    expect(new Set(HOST_ERROR_CODES).size).toBe(HOST_ERROR_CODES.length)
    expect(new Set(CLIENT_ERROR_CODES).size).toBe(CLIENT_ERROR_CODES.length)
    for (const code of LOCALIZED_CODES) expect(code).toMatch(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u)
    for (const code of CLIENT_ERROR_CODES) expect(HOST_ERROR_CODES).not.toContain(code)
  })

  it('matches every code the Host source can emit', () => {
    expect(emittedHostCodes()).toEqual([...HOST_ERROR_CODES].sort())
  })
})

describe('localized error copy (R01.19)', () => {
  it.each([
    ['zh', zh],
    ['en', en],
  ])('has a non-empty failure type for every code in %s', (_language, dictionary) => {
    for (const code of LOCALIZED_CODES) {
      const key = `failure.type.${code}`
      const copy = (dictionary as Record<string, unknown>)[key]
      expect(copy, `missing ${key}`).toEqual(expect.any(String))
      expect(copy, `empty ${key}`).not.toBe('')
    }
  })

  it('has no stale failure-type key outside the canonical code set', () => {
    expect(
      Object.keys(zh)
        .filter((key) => key.startsWith('failure.type.'))
        .sort(),
    ).toEqual(REQUIRED_FAILURE_TYPE_KEYS)
    expect(
      Object.keys(en)
        .filter((key) => key.startsWith('failure.type.'))
        .sort(),
    ).toEqual(REQUIRED_FAILURE_TYPE_KEYS)
  })

  it('maps each known code to its own localized type and unknown codes to the fallback', () => {
    for (const code of LOCALIZED_CODES) expect(failureTypeKey(code)).toBe(`failure.type.${code}`)
    expect(failureTypeKey('brand-new-host-code')).toBe('failure.type.unknown')
  })
})
