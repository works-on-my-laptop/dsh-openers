/**
 * Linux adapter tests (R03.6, R03.8, R03.13). The launch and open-config cases
 * inject a recording spawn, so no process starts; the last describe is the
 * real-machine half and runs only on Linux.
 */
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createLinuxPlatform,
  PlatformUnsupportedError,
  type ProcessOptions,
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

  it('leaves a .desktop entry to the not-launchable judgement until the locator lands (R03.6)', () => {
    const desktopEntry = '/usr/share/applications/code.desktop'
    const executable = '/usr/bin/code'
    const platform = createLinuxPlatform({
      isFile: (path) => path === desktopEntry || path === executable,
      // Desktop entries normally carry no executable bit; the adapter must not guess a locator.
      isExecutable: (path) => path === executable,
    })

    expect(platform.isLaunchable(desktopEntry)).toBe(false)
    expect(platform.isLaunchable(executable)).toBe(true)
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
