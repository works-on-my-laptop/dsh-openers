import { describe, expect, it } from 'vitest'
import { buildCommandLine } from '../src/host/platform/command-line'

describe('Windows command-line construction (R02.12)', () => {
  it('leaves arguments without spaces, tabs, or quotes unchanged', () => {
    expect(buildCommandLine('C:\\Windows\\notepad.exe', ['--new-window', 'C:\\workspace'])).toBe(
      String.raw`C:\Windows\notepad.exe --new-window C:\workspace`,
    )
  })

  it('quotes the executable and arguments that contain spaces', () => {
    expect(buildCommandLine('C:\\Program Files\\App\\app.exe', ['C:\\workspace\\demo project'])).toBe(
      String.raw`"C:\Program Files\App\app.exe" "C:\workspace\demo project"`,
    )
  })

  it('quotes arguments that contain a tab', () => {
    expect(buildCommandLine('app.exe', ['a\tb'])).toBe('app.exe "a\tb"')
  })

  it('escapes embedded quotes as backslash-quote', () => {
    expect(buildCommandLine('app.exe', ['say "hello"'])).toBe(String.raw`app.exe "say \"hello\""`)
    expect(buildCommandLine('app.exe', ['"'])).toBe(String.raw`app.exe "\""`)
  })

  it('doubles the backslashes that precede an embedded quote', () => {
    expect(buildCommandLine('app.exe', ['a\\"b'])).toBe(String.raw`app.exe "a\\\"b"`)
  })

  it('doubles trailing backslashes before the closing quote', () => {
    expect(buildCommandLine('app.exe', ['C:\\Program Files\\'])).toBe(String.raw`app.exe "C:\Program Files\\"`)
    expect(buildCommandLine('app.exe', ['a \\'])).toBe(String.raw`app.exe "a \\"`)
  })

  it('leaves trailing backslashes alone when the argument needs no quotes', () => {
    expect(buildCommandLine('app.exe', ['C:\\workspace\\'])).toBe('app.exe C:\\workspace\\')
  })

  it('quotes an empty argument instead of dropping it', () => {
    expect(buildCommandLine('app.exe', ['', 'next'])).toBe('app.exe "" next')
  })

  it('quotes a substituted Chinese workspace path that contains a space', () => {
    expect(buildCommandLine('C:\\apps\\Code.exe', ['D:\\工作区\\演示 项目', '--reuse-window'])).toBe(
      'C:\\apps\\Code.exe "D:\\工作区\\演示 项目" --reuse-window',
    )
  })
})
