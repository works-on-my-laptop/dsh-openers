import { describe, expect, it } from 'vitest'
import { createFakePlatform, type PathSemantics } from './support/host'

const WINDOWS_FIXTURE = 'C:\\apps\\Code.exe'

function isAbsolute(path: string, pathSemantics: PathSemantics): boolean {
  return createFakePlatform({ pathSemantics }).platform.isAbsolute(path)
}

describe('fake platform path semantics (R03.2 premise)', () => {
  it('judges the same Windows fixture absolute under Windows rules and relative under POSIX rules', () => {
    expect(isAbsolute(WINDOWS_FIXTURE, 'windows')).toBe(true)
    expect(isAbsolute(WINDOWS_FIXTURE, 'posix')).toBe(false)
  })

  it('judges the same UNC fixture absolute under Windows rules and relative under POSIX rules', () => {
    expect(isAbsolute('\\\\server\\share\\Code.exe', 'windows')).toBe(true)
    expect(isAbsolute('\\\\server\\share\\Code.exe', 'posix')).toBe(false)
  })

  it('keeps Windows rules as the default so the existing C:\\ fixtures keep their verdict', () => {
    const platform = createFakePlatform().platform

    expect(platform.isAbsolute(WINDOWS_FIXTURE)).toBe(true)
    expect(platform.isAbsolute('apps\\Code.exe')).toBe(false)
  })

  it.each(['C:\\apps\\Code.exe', 'C:/apps/Code.exe', '\\\\server\\share\\Code.exe', '\\\\?\\C:\\apps\\Code.exe'])(
    'calls %s absolute under Windows rules',
    (path) => {
      expect(isAbsolute(path, 'windows')).toBe(true)
    },
  )

  it.each(['apps\\Code.exe', 'Code.exe', 'C:', ''])('calls "%s" relative under Windows rules', (path) => {
    expect(isAbsolute(path, 'windows')).toBe(false)
  })

  it('calls a rooted POSIX path absolute under both rule sets, as win32 does', () => {
    // Windows treats a leading separator as rooted, so `/usr/bin/code` is absolute
    // there too; without that, fixtures built from real host paths (temp
    // directories, which are POSIX paths on Linux and macOS) would turn relative.
    expect(isAbsolute('/usr/bin/code', 'windows')).toBe(true)
    expect(isAbsolute('/usr/bin/code', 'posix')).toBe(true)
    expect(isAbsolute('usr/bin/code', 'posix')).toBe(false)
  })
})
