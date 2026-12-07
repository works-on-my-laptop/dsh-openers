import { describe, expect, it } from 'vitest'
import { iconTextOf, unquotePath } from '../src/shared/path-text'

describe('unquotePath (R01.10)', () => {
  it.each([
    ['a double-quoted path', '"C:\\apps\\Code.exe"', 'C:\\apps\\Code.exe'],
    ['a single-quoted path', "'C:\\apps\\Code.exe'", 'C:\\apps\\Code.exe'],
    ['a quoted path with surrounding spaces', '  "C:\\apps\\Code.exe"  ', 'C:\\apps\\Code.exe'],
    ['an unquoted path', 'C:\\apps\\Code.exe', 'C:\\apps\\Code.exe'],
    ['mismatched quotes', '"C:\\apps\\Code.exe\'', '"C:\\apps\\Code.exe\''],
    ['a lone quote', '"', '"'],
    ['a pair of empty quotes', '""', ''],
    ['an empty string', '', ''],
  ])('normalizes %s', (_case, input, expected) => {
    expect(unquotePath(input)).toBe(expected)
  })
})

describe('iconTextOf (R01.10)', () => {
  it.each([
    ['no icon at all', null, null],
    ['an empty field', '', null],
    ['a pair of empty quotes', '""', null],
    ['a quoted icon path', ' "C:\\icons\\code.png" ', 'C:\\icons\\code.png'],
    ['an unquoted icon path', 'C:\\icons\\code.png', 'C:\\icons\\code.png'],
  ])('normalizes %s', (_case, input, expected) => {
    expect(iconTextOf(input)).toBe(expected)
  })
})
