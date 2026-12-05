import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { resolveConfigPath, resolveDshHome, resolveIconCacheDir } from '../src/host/paths'

describe('DSH paths (R01.1, R01.12)', () => {
  it('uses DSH_HOME when it is set and non-blank', () => {
    const env = { DSH_HOME: 'D:\\dsh-home' }

    expect(resolveDshHome(env, 'C:\\Users\\demo')).toBe('D:\\dsh-home')
    expect(resolveConfigPath(env, 'C:\\Users\\demo')).toBe(
      join('D:\\dsh-home', 'plugins', 'dsh-openers', 'settings.json'),
    )
    expect(resolveIconCacheDir(env, 'C:\\Users\\demo')).toBe(join('D:\\dsh-home', 'cache', 'dsh-openers', 'icons'))
  })

  it('falls back to .dsh under the user home when DSH_HOME is absent or blank', () => {
    for (const env of [{}, { DSH_HOME: '   ' }]) {
      expect(resolveDshHome(env, 'C:\\Users\\demo')).toBe(join('C:\\Users\\demo', '.dsh'))
      expect(resolveConfigPath(env, 'C:\\Users\\demo')).toBe(
        join('C:\\Users\\demo', '.dsh', 'plugins', 'dsh-openers', 'settings.json'),
      )
      expect(resolveIconCacheDir(env, 'C:\\Users\\demo')).toBe(
        join('C:\\Users\\demo', '.dsh', 'cache', 'dsh-openers', 'icons'),
      )
    }
  })
})
