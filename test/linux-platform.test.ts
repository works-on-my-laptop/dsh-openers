/**
 * Linux adapter tests (R03.6, R03.7, R03.8, R03.13). The launch, `.desktop`, and
 * open-config cases inject a recording spawn, so no process starts; the final
 * two describes are the real-machine half and run only on Linux.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createLinuxPlatform,
  PlatformUnsupportedError,
  type ProcessOptions,
  readDesktopExecutable,
  type SpawnFn,
  XDG_OPEN_EXE,
} from '../src/host/platform'

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-linux-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop()
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  }
})

interface RecordedSpawn {
  command: string
  args: readonly string[]
  options: ProcessOptions
}

interface SpawnControl {
  spawn?: () => void
  error?: (error: Error) => void
}

/** Record the spawn call and let the test decide when the fake process reports back. */
function createSpawnSeam() {
  const calls: RecordedSpawn[] = []
  const controls: SpawnControl[] = []
  const unref = vi.fn()
  const spawn: SpawnFn = (command, args, options) => {
    calls.push({ command, args, options })
    const control: SpawnControl = {}
    controls.push(control)
    return {
      once(event: 'spawn' | 'error', listener: (value?: unknown) => void) {
        if (event === 'spawn') control.spawn = listener as () => void
        else control.error = listener as (error: Error) => void
        return undefined
      },
      unref,
    }
  }
  return { spawn, calls, controls, unref }
}

const ENV: NodeJS.ProcessEnv = {
  PATH: '/usr/bin',
  HOME: '/home/demo',
  SSH_AUTH_SOCK: '/tmp/agent.sock',
  GITHUB_TOKEN: 'ghp_example',
  OPENAI_API_KEY: 'sk-example',
  DISPLAY: ':0',
}

describe('Linux launcher (R03.6, R03.8)', () => {
  const EXE = '/usr/bin/code'
  const CWD = '/workspace/demo'
  const ARGV = [CWD, '--reuse-window']

  it('starts the executable directly in the workspace directory and does not wait for it', async () => {
    const { spawn, calls, controls, unref } = createSpawnSeam()
    const platform = createLinuxPlatform({ spawn, env: ENV })

    const launched = platform.launch(EXE, ARGV, CWD)
    controls[0]?.spawn?.()
    await launched

    expect(calls).toHaveLength(1)
    const call = calls[0]
    if (call === undefined) throw new Error('expected one spawn call')
    expect(call.command).toBe(EXE)
    expect(call.args).toEqual(ARGV)
    expect(call.options.cwd).toBe(CWD)
    expect(call.options.detached).toBe(true)
    expect(call.options.stdio).toBe('ignore')
    expect(call.options.windowsHide).toBe(false)
    expect(Object.keys(call.options).sort()).toEqual(['cwd', 'detached', 'env', 'stdio', 'windowsHide'])
    expect(call.options).not.toHaveProperty('shell')
    expect(unref).toHaveBeenCalledTimes(1)
  })

  it('hands the child an environment without credentials and keeps SSH_AUTH_SOCK', async () => {
    const { spawn, calls, controls } = createSpawnSeam()
    const platform = createLinuxPlatform({ spawn, env: ENV })

    const launched = platform.launch(EXE, [], CWD)
    controls[0]?.spawn?.()
    await launched

    const environment = calls[0]?.options.env
    if (environment === undefined) throw new Error('expected a launch environment')
    expect(environment.PATH).toBe('/usr/bin')
    expect(environment.HOME).toBe('/home/demo')
    expect(environment.SSH_AUTH_SOCK).toBe('/tmp/agent.sock')
    for (const credential of ['GITHUB_TOKEN', 'OPENAI_API_KEY']) {
      expect(environment).not.toHaveProperty(credential)
    }
  })

  it('rejects and does not unref when the executable cannot start', async () => {
    const { spawn, controls, unref } = createSpawnSeam()
    const platform = createLinuxPlatform({ spawn, env: ENV })

    const launched = platform.launch('/usr/local/bin/missing', [], CWD)
    controls[0]?.error?.(new Error('spawn ENOENT'))
    await expect(launched).rejects.toThrow('spawn ENOENT')

    expect(unref).not.toHaveBeenCalled()
  })
})

describe('Linux .desktop locator (R03.7)', () => {
  const CWD = '/workspace/demo'
  const ARGV = [CWD, '--reuse-window']

  /**
   * Write one real `.desktop` fixture and build an adapter whose path checks
   * recognise the entry and the executable its content names. The reader stays
   * the real one, so reading and parsing are covered together.
   */
  function desktopCase(content: string, executable: string, spawn?: SpawnFn) {
    const directory = temporaryDirectory()
    const entry = join(directory, 'demo.desktop')
    writeFileSync(entry, content, 'utf8')
    const platform = createLinuxPlatform({
      isFile: (path) => path === entry || path === executable,
      isExecutable: (path) => path === executable,
      spawn,
      env: ENV,
    })
    return { entry, platform }
  }

  it('starts the executable named by TryExec when the entry has one', async () => {
    const { spawn, calls, controls } = createSpawnSeam()
    const { entry, platform } = desktopCase(
      '[Desktop Entry]\nTryExec=/usr/bin/code\nExec=/usr/bin/other %F\n',
      '/usr/bin/code',
      spawn,
    )

    expect(platform.isLaunchable(entry)).toBe(true)
    const launched = platform.launch(entry, ARGV, CWD)
    controls[0]?.spawn?.()
    await launched

    expect(calls[0]?.command).toBe('/usr/bin/code')
    expect(calls[0]?.args).toEqual(ARGV)
  })

  it('falls back to the first Exec token when TryExec is absent', async () => {
    const { spawn, calls, controls } = createSpawnSeam()
    const { entry, platform } = desktopCase('[Desktop Entry]\nExec=/usr/bin/code %U\n', '/usr/bin/code', spawn)

    expect(platform.isLaunchable(entry)).toBe(true)
    const launched = platform.launch(entry, ARGV, CWD)
    controls[0]?.spawn?.()
    await launched

    expect(calls[0]?.command).toBe('/usr/bin/code')
    expect(calls[0]?.args).toEqual(ARGV)
  })

  it('removes the quotes around a quoted Exec path that contains spaces', async () => {
    const executable = '/opt/Visual Studio Code/bin/code'
    const { spawn, calls, controls } = createSpawnSeam()
    const { entry, platform } = desktopCase(`[Desktop Entry]\nExec="${executable}" %F\n`, executable, spawn)

    expect(platform.isLaunchable(entry)).toBe(true)
    const launched = platform.launch(entry, ARGV, CWD)
    controls[0]?.spawn?.()
    await launched

    expect(calls[0]?.command).toBe(executable)
    expect(calls[0]?.args).toEqual(ARGV)
  })

  it('never forwards the field codes in Exec as arguments', async () => {
    const { spawn, calls, controls } = createSpawnSeam()
    const { entry, platform } = desktopCase(
      '[Desktop Entry]\nExec=/usr/bin/code --reuse-window %F %u %i %c %k\n',
      '/usr/bin/code',
      spawn,
    )

    expect(platform.isLaunchable(entry)).toBe(true)
    const launched = platform.launch(entry, ARGV, CWD)
    controls[0]?.spawn?.()
    await launched

    expect(calls[0]?.command).toBe('/usr/bin/code')
    expect(calls[0]?.args).toEqual(ARGV)
    expect(calls[0]?.args.join(' ')).not.toContain('%')
  })

  it('marks an entry unlaunchable and refuses to start it when no absolute executable is located', async () => {
    const { spawn, calls } = createSpawnSeam()
    const { entry, platform } = desktopCase('[Desktop Entry]\nExec=code %F\n', '/usr/bin/code', spawn)

    expect(platform.isLaunchable(entry)).toBe(false)
    await expect(platform.launch(entry, ARGV, CWD)).rejects.toThrow('does not locate an absolute executable')
    expect(calls).toHaveLength(0)
  })

  it('marks an entry unlaunchable when the executable it locates is missing', () => {
    const directory = temporaryDirectory()
    const entry = join(directory, 'demo.desktop')
    writeFileSync(entry, '[Desktop Entry]\nExec=/usr/bin/gone %F\n', 'utf8')
    const platform = createLinuxPlatform({
      isFile: (path) => path === entry,
      isExecutable: () => true,
    })

    expect(platform.isLaunchable(entry)).toBe(false)
  })
})

describe('Linux open-config (R03.13)', () => {
  const DIRECTORY = '/home/demo/.dsh/plugins/dsh-openers'

  it('runs xdg-open with the directory as its one argument', async () => {
    const { spawn, calls, controls } = createSpawnSeam()
    const platform = createLinuxPlatform({ spawn, env: { ...ENV, DISPLAY: ':0' } })

    const opened = platform.openConfig(DIRECTORY)
    controls[0]?.spawn?.()
    await opened

    expect(calls).toHaveLength(1)
    const call = calls[0]
    if (call === undefined) throw new Error('expected one spawn call')
    expect(call.command).toBe(XDG_OPEN_EXE)
    expect(call.command).toBe('xdg-open')
    expect(call.args).toEqual([DIRECTORY])
    expect(call.options.cwd).toBe(DIRECTORY)
    expect(call.options.detached).toBe(false)
    expect(call.options.stdio).toBe('ignore')
    expect(Object.keys(call.options).sort()).toEqual(['cwd', 'detached', 'env', 'stdio', 'windowsHide'])
    expect(call.options).not.toHaveProperty('shell')
    expect(call.options.env.DISPLAY).toBe(':0')
    expect(call.options.env).not.toHaveProperty('GITHUB_TOKEN')
  })

  it('accepts a Wayland-only session', async () => {
    const { spawn, calls, controls } = createSpawnSeam()
    const platform = createLinuxPlatform({ spawn, env: { PATH: '/usr/bin', WAYLAND_DISPLAY: 'wayland-0' } })

    const opened = platform.openConfig(DIRECTORY)
    controls[0]?.spawn?.()
    await opened

    expect(calls).toHaveLength(1)
    expect(calls[0]?.args).toEqual([DIRECTORY])
  })

  it('refuses without calling out when neither DISPLAY nor WAYLAND_DISPLAY is set', async () => {
    const { spawn, calls } = createSpawnSeam()
    const platform = createLinuxPlatform({ spawn, env: { PATH: '/usr/bin', HOME: '/home/demo' } })

    const refusal = await platform.openConfig(DIRECTORY).then(
      () => null,
      (reason: Error) => reason,
    )
    expect(refusal).toBeInstanceOf(PlatformUnsupportedError)
    expect(refusal).toMatchObject({ code: 'unsupported' })
    expect(refusal?.message).toContain('linux')
    expect(refusal?.message).toContain('DISPLAY')
    expect(refusal?.message).toContain('WAYLAND_DISPLAY')
    expect(calls).toHaveLength(0)
  })

  it('treats an empty desktop variable as no session', async () => {
    const { spawn, calls } = createSpawnSeam()
    const platform = createLinuxPlatform({ spawn, env: { PATH: '/usr/bin', DISPLAY: '', WAYLAND_DISPLAY: '' } })

    await expect(platform.openConfig(DIRECTORY)).rejects.toBeInstanceOf(PlatformUnsupportedError)
    expect(calls).toHaveLength(0)
  })

  it('rejects when xdg-open cannot start', async () => {
    const { spawn, controls } = createSpawnSeam()
    const platform = createLinuxPlatform({ spawn, env: { ...ENV, DISPLAY: ':0' } })

    const opened = platform.openConfig(DIRECTORY)
    controls[0]?.error?.(new Error('spawn xdg-open ENOENT'))
    await expect(opened).rejects.toThrow('spawn xdg-open ENOENT')
  })
})

describe('Linux real-machine launch (R03.6, R03.8)', () => {
  it.skipIf(process.platform !== 'linux')(
    'starts a real /bin/sh that writes into the workspace directory',
    async () => {
      const workspace = temporaryDirectory()
      const platform = createLinuxPlatform()

      await platform.launch('/bin/sh', ['-c', 'printf ok > launched.txt'], workspace)

      await vi.waitFor(
        () => {
          expect(readFileSync(join(workspace, 'launched.txt'), 'utf8')).toBe('ok')
        },
        { timeout: 10_000, interval: 50 },
      )
    },
    15_000,
  )
})

describe('Linux real-machine .desktop locator (R03.7)', () => {
  // /usr/share/applications exists only on Linux; there is no equivalent to read
  // on Windows or macOS, so this evidence is skipped nowhere else and never on
  // Linux, where finding no usable entry is a failure rather than a skip.
  it.skipIf(process.platform !== 'linux')(
    'resolves a real /usr/share/applications entry to an executable that exists',
    () => {
      const directory = '/usr/share/applications'
      const entries = readdirSync(directory)
        .filter((name) => name.endsWith('.desktop'))
        .map((name) => join(directory, name))
      expect(entries.length, `no .desktop files under ${directory}`).toBeGreaterThan(0)

      const resolved = entries
        .map((entry) => ({ entry, exe: readDesktopExecutable(entry) }))
        .filter((candidate): candidate is { entry: string; exe: string } => candidate.exe !== null)
      expect(
        resolved.length,
        `none of the ${entries.length} .desktop files under ${directory} locates an absolute executable`,
      ).toBeGreaterThan(0)

      const platform = createLinuxPlatform()
      const launchable = resolved.filter((candidate) => platform.isLaunchable(candidate.entry))
      expect(
        launchable.length,
        `the adapter accepts none of the ${resolved.length} resolvable .desktop files under ${directory}`,
      ).toBeGreaterThan(0)

      const sample = launchable[0]
      if (sample === undefined) throw new Error('unreachable: launchable is not empty')
      expect(existsSync(sample.exe), `${sample.entry} resolved to ${sample.exe}, which does not exist`).toBe(true)
      expect(platform.isFile(sample.exe)).toBe(true)
    },
  )
})
