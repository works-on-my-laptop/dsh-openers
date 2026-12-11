/**
 * `.desktop` locator tests (R03.7). The parser is a pure function over file
 * contents, the read shell touches one temporary file, and the last case drives
 * the real route with the real Linux adapter — so an entry that locates no
 * executable is marked unavailable and its launch is never attempted.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '../src/host'
import {
  type CommandLookup,
  createLinuxPlatform,
  readDesktopExecutable,
  resolveDesktopExecutable,
  type SpawnFn,
} from '../src/host/platform'
import { createHostContext, request, routeAt } from './support/host'

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-desktop-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop()
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  }
})

describe('.desktop locator (R03.7)', () => {
  it('prefers TryExec over the Exec command line', () => {
    const content = ['[Desktop Entry]', 'TryExec=/usr/bin/code', 'Exec=/usr/bin/other --new-window %F'].join('\n')

    expect(resolveDesktopExecutable(content)).toBe('/usr/bin/code')
  })

  it('takes the first Exec token and removes its surrounding quotes', () => {
    const content = ['[Desktop Entry]', 'Exec="/opt/Visual Studio Code/bin/code" --new-window %F'].join('\n')

    expect(resolveDesktopExecutable(content)).toBe('/opt/Visual Studio Code/bin/code')
  })

  it('removes single quotes as well', () => {
    const content = ['[Desktop Entry]', "Exec='/opt/My Editor/bin/code' %U"].join('\n')

    expect(resolveDesktopExecutable(content)).toBe('/opt/My Editor/bin/code')
  })

  it('returns only the executable, never the field codes that follow it', () => {
    const content = ['[Desktop Entry]', 'Exec=/usr/bin/code %F %u %i %c %k'].join('\n')

    expect(resolveDesktopExecutable(content)).toBe('/usr/bin/code')
  })

  it('ignores the Exec key of a desktop action group', () => {
    const content = [
      '[Desktop Entry]',
      'Exec=/usr/bin/code %U',
      '',
      '[Desktop Action new-window]',
      'Exec=/usr/bin/other --new-window %U',
    ].join('\n')

    expect(resolveDesktopExecutable(content)).toBe('/usr/bin/code')
    expect(
      resolveDesktopExecutable(['[Desktop Entry]', '[Desktop Action new-window]', 'Exec=/usr/bin/other'].join('\n')),
    ).toBeNull()
  })

  it('treats a bare command name or a relative path as unresolvable', () => {
    expect(resolveDesktopExecutable('[Desktop Entry]\nExec=code %F\n')).toBeNull()
    expect(resolveDesktopExecutable('[Desktop Entry]\nExec=./bin/code\n')).toBeNull()
  })

  it('falls back to Exec when TryExec carries a bare command name', () => {
    // TryExec is preferred, but a bare command name is not an answer this locator
    // can use — it never searches PATH. Falling through keeps entries like
    // LibreOffice's (`TryExec=libreoffice`, `Exec=/usr/bin/libreoffice`) usable
    // instead of disqualifying them on a key that could not have been resolved.
    const content = ['[Desktop Entry]', 'TryExec=code', 'Exec=/usr/bin/code %F'].join('\n')

    expect(resolveDesktopExecutable(content)).toBe('/usr/bin/code')
  })

  it('still prefers TryExec when both keys carry an absolute path', () => {
    const content = ['[Desktop Entry]', 'TryExec=/opt/code/bin/code', 'Exec=/usr/bin/code %F'].join('\n')

    expect(resolveDesktopExecutable(content)).toBe('/opt/code/bin/code')
  })

  it('treats an empty TryExec as absent', () => {
    const content = ['[Desktop Entry]', 'TryExec=', 'Exec=/usr/bin/code %F'].join('\n')

    expect(resolveDesktopExecutable(content)).toBe('/usr/bin/code')
  })

  it('applies the format escapes before splitting the command line', () => {
    const content = ['[Desktop Entry]', 'Exec="/opt/My\\sEditor/bin/code" %F'].join('\n')

    expect(resolveDesktopExecutable(content)).toBe('/opt/My Editor/bin/code')
  })

  it('returns null when the file carries no usable key', () => {
    expect(resolveDesktopExecutable('')).toBeNull()
    expect(resolveDesktopExecutable('[Desktop Entry]\nName=Code\nType=Application\n')).toBeNull()
    expect(resolveDesktopExecutable('Exec=/usr/bin/code\n')).toBeNull()
  })

  it('reads the entry from disk and answers null for an unreadable path', () => {
    const directory = temporaryDirectory()
    const entry = join(directory, 'demo.desktop')
    writeFileSync(entry, '[Desktop Entry]\nExec=/usr/bin/code %F\n', 'utf8')

    expect(readDesktopExecutable(entry)).toBe('/usr/bin/code')
    expect(readDesktopExecutable(join(directory, 'missing.desktop'))).toBeNull()
  })
})

describe('unresolvable .desktop entry at the route (R03.7)', () => {
  const CONFIG_ROUTE = '/dsh-openers/config'
  const OPEN_ROUTE = '/dsh-openers/open'
  const ENTRY = '/usr/share/applications/broken.desktop'
  const EXE = '/usr/bin/code'
  const WORKSPACE = '/workspace/demo'
  const ENTRIES = {
    headerButton: 'flat',
    heroButton: 'flat',
    sessionHeader: 'menu',
    workspaceRow: 'menu',
  } as const

  it('marks the opener unavailable and never asks the platform to launch it', async () => {
    let spawnCalls = 0
    const spawn: SpawnFn = () => {
      spawnCalls += 1
      throw new Error('an unresolved desktop entry must not start a process')
    }
    const platform = createLinuxPlatform({
      isFile: (path) => path === ENTRY || path === EXE,
      isExecutable: (path) => path === EXE,
      isDirectory: (path) => path === WORKSPACE,
      resolveDesktopEntry: (path) => (path === ENTRY ? '[Desktop Entry]\nExec=code %F\n' : null),
      spawn,
      env: {},
    })
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeFileSync(
      configPath,
      `${JSON.stringify(
        {
          version: 1,
          revision: 3,
          openers: [{ id: 'entry', name: 'Broken entry', exe: ENTRY, args: ['{path}'], icon: null, enabled: true }],
          entries: ENTRIES,
        },
        null,
        2,
      )}\n`,
      'utf8',
    )
    const host = createHostContext()
    mount(host.ctx, { configPath, platform })

    const listed = await request(routeAt(host.routes, CONFIG_ROUTE), { method: 'GET' })
    expect(listed.response.statusCode).toBe(200)
    expect(JSON.parse(listed.body())).toMatchObject({
      openers: [expect.objectContaining({ id: 'entry', available: false })],
    })

    const opened = await request(routeAt(host.routes, OPEN_ROUTE), {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ openerId: 'entry', path: WORKSPACE }),
    })

    expect(opened.response.statusCode).toBe(404)
    expect(JSON.parse(opened.body())).toMatchObject({ code: 'opener-unavailable' })
    expect(spawnCalls).toBe(0)
  })
})

describe('bare command names (ticket 12)', () => {
  const lookup: CommandLookup = {
    findCommand: (name) => (name === 'nautilus' ? '/usr/bin/nautilus' : null),
  }

  it('resolves an Exec first token that is a bare command name', () => {
    const content = ['[Desktop Entry]', 'Exec=nautilus --new-window %U'].join('\n')

    expect(resolveDesktopExecutable(content, lookup)).toBe('/usr/bin/nautilus')
  })

  it('resolves a bare TryExec before consulting Exec', () => {
    const content = ['[Desktop Entry]', 'TryExec=nautilus', 'Exec=/usr/bin/other %F'].join('\n')

    expect(resolveDesktopExecutable(content, lookup)).toBe('/usr/bin/nautilus')
  })

  it('still answers null when PATH has no such command', () => {
    const content = ['[Desktop Entry]', 'Exec=does-not-exist %U'].join('\n')

    expect(resolveDesktopExecutable(content, lookup)).toBeNull()
  })

  it('never consults the lookup for an absolute path', () => {
    const never: CommandLookup = {
      findCommand: () => {
        throw new Error('the lookup must not be consulted')
      },
    }
    const content = ['[Desktop Entry]', 'Exec=/snap/bin/firefox %u'].join('\n')

    expect(resolveDesktopExecutable(content, never)).toBe('/snap/bin/firefox')
  })

  it('threads the lookup through the file reader', () => {
    const directory = temporaryDirectory()
    const entry = join(directory, 'files.desktop')
    writeFileSync(entry, ['[Desktop Entry]', 'Exec=nautilus --new-window %U'].join('\n'))

    expect(readDesktopExecutable(entry, lookup)).toBe('/usr/bin/nautilus')
    expect(readDesktopExecutable(entry)).toBeNull()
  })

  it('launches the resolved absolute path from a .desktop target', async () => {
    const directory = temporaryDirectory()
    const entry = join(directory, 'files.desktop')
    const executable = join(directory, 'nautilus')
    writeFileSync(entry, ['[Desktop Entry]', 'Exec=nautilus --new-window %U'].join('\n'))
    writeFileSync(executable, '#!/bin/sh\n')
    const commands: string[] = []
    let reportSpawned: (() => void) | undefined
    const spawn: SpawnFn = (command) => {
      commands.push(command)
      return {
        once(event: 'spawn' | 'error', listener: (value?: unknown) => void) {
          if (event === 'spawn') reportSpawned = listener as () => void
          return undefined
        },
        unref: () => undefined,
      }
    }
    const platform = createLinuxPlatform({
      spawn,
      commandLookup: { findCommand: (name) => (name === 'nautilus' ? executable : null) },
      // The executable bit is a POSIX fact; this suite also runs on Windows.
      isExecutable: () => true,
      env: { PATH: '/usr/bin' },
    })

    expect(platform.isLaunchable(entry)).toBe(true)
    const launched = platform.launch(entry, [], '/tmp')
    reportSpawned?.()
    await launched
    expect(commands).toEqual([executable])
  })
})
