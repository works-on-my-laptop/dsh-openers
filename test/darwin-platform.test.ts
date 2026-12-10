/**
 * macOS adapter tests (R03.4, R03.8, R03.13). The launch and open-config cases
 * inject a recording spawn, so no process starts; the last describe is the
 * real-machine half and runs only on macOS.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createDarwinPlatform,
  OPEN_APPLICATION_FLAG,
  OPEN_EXE,
  type ProcessOptions,
  type SpawnFn,
} from '../src/host/platform'

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-darwin-'))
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
  HOME: '/Users/demo',
  SSH_AUTH_SOCK: '/tmp/agent.sock',
  GITHUB_TOKEN: 'ghp_example',
  OPENAI_API_KEY: 'sk-example',
}

describe('macOS launcher (R03.4, R03.8)', () => {
  const CWD = '/workspace/demo'
  const ARGV = [CWD, '--reuse-window']
  const EXE = '/usr/local/bin/code'
  const BUNDLE = '/Applications/Visual Studio Code.app'

  it('hands an application bundle to open with -a and the workspace as the file to open', async () => {
    const { spawn, calls, controls, unref } = createSpawnSeam()
    const platform = createDarwinPlatform({
      isFile: () => false,
      isDirectory: (path) => path === BUNDLE,
      spawn,
      env: ENV,
    })

    const launched = platform.launch(BUNDLE, ARGV, CWD)
    controls[0]?.spawn?.()
    await launched

    expect(calls).toHaveLength(1)
    const call = calls[0]
    if (call === undefined) throw new Error('expected one spawn call')
    expect(call.command).toBe(OPEN_EXE)
    expect(call.command).toBe('open')
    expect(call.args).toEqual([OPEN_APPLICATION_FLAG, BUNDLE, '--', CWD])
    expect(call.args).not.toContain('--reuse-window')
    expect(call.options.cwd).toBe(CWD)
    expect(call.options.detached).toBe(true)
    expect(call.options.stdio).toBe('ignore')
    expect(call.options.windowsHide).toBe(false)
    expect(Object.keys(call.options).sort()).toEqual(['cwd', 'detached', 'env', 'stdio', 'windowsHide'])
    expect(call.options).not.toHaveProperty('shell')
    expect(unref).toHaveBeenCalledTimes(1)
  })

  it('starts a regular file directly with the argv built from the template', async () => {
    const { spawn, calls, controls, unref } = createSpawnSeam()
    const platform = createDarwinPlatform({
      isFile: (path) => path === EXE,
      isDirectory: () => false,
      spawn,
      env: ENV,
    })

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
    expect(unref).toHaveBeenCalledTimes(1)
  })

  it('does not treat a regular file ending in .app as a bundle', async () => {
    const FILE = '/opt/tools/helper.app'
    const { spawn, calls, controls } = createSpawnSeam()
    const platform = createDarwinPlatform({
      isFile: (path) => path === FILE,
      isDirectory: () => false,
      spawn,
      env: ENV,
    })

    const launched = platform.launch(FILE, [CWD], CWD)
    controls[0]?.spawn?.()
    await launched

    expect(calls[0]?.command).toBe(FILE)
    expect(calls[0]?.args).toEqual([CWD])
  })

  it('hands the child an environment without credentials and keeps SSH_AUTH_SOCK', async () => {
    const { spawn, calls, controls } = createSpawnSeam()
    const platform = createDarwinPlatform({
      isFile: (path) => path === EXE,
      isDirectory: () => false,
      spawn,
      env: ENV,
    })

    const launched = platform.launch(EXE, [], CWD)
    controls[0]?.spawn?.()
    await launched

    const environment = calls[0]?.options.env
    if (environment === undefined) throw new Error('expected a launch environment')
    expect(environment.PATH).toBe('/usr/bin')
    expect(environment.HOME).toBe('/Users/demo')
    expect(environment.SSH_AUTH_SOCK).toBe('/tmp/agent.sock')
    for (const credential of ['GITHUB_TOKEN', 'OPENAI_API_KEY']) {
      expect(environment).not.toHaveProperty(credential)
    }
  })

  it('rejects and does not unref when the executable cannot start', async () => {
    const { spawn, controls, unref } = createSpawnSeam()
    const platform = createDarwinPlatform({
      isFile: () => true,
      isDirectory: () => false,
      spawn,
      env: ENV,
    })

    const launched = platform.launch(EXE, [], CWD)
    controls[0]?.error?.(new Error('spawn ENOENT'))
    await expect(launched).rejects.toThrow('spawn ENOENT')

    expect(unref).not.toHaveBeenCalled()
  })
})

describe('macOS open-config (R03.13)', () => {
  const DIRECTORY = '/Users/demo/.dsh/plugins/dsh-openers'

  it('runs open with the directory as its one argument', async () => {
    const { spawn, calls, controls } = createSpawnSeam()
    const platform = createDarwinPlatform({ spawn, env: ENV })

    const opened = platform.openConfig(DIRECTORY)
    controls[0]?.spawn?.()
    await opened

    expect(calls).toHaveLength(1)
    const call = calls[0]
    if (call === undefined) throw new Error('expected one spawn call')
    expect(call.command).toBe(OPEN_EXE)
    expect(call.command).toBe('open')
    expect(call.args).toEqual([DIRECTORY])
    expect(call.options.cwd).toBe(DIRECTORY)
    expect(call.options.detached).toBe(false)
    expect(call.options.stdio).toBe('ignore')
    expect(Object.keys(call.options).sort()).toEqual(['cwd', 'detached', 'env', 'stdio', 'windowsHide'])
    expect(call.options).not.toHaveProperty('shell')
    expect(call.options.env).not.toHaveProperty('GITHUB_TOKEN')
    expect(call.options.env.SSH_AUTH_SOCK).toBe('/tmp/agent.sock')
  })

  it('rejects when open cannot start', async () => {
    const { spawn, controls } = createSpawnSeam()
    const platform = createDarwinPlatform({ spawn, env: ENV })

    const opened = platform.openConfig(DIRECTORY)
    controls[0]?.error?.(new Error('spawn open ENOENT'))
    await expect(opened).rejects.toThrow('spawn open ENOENT')
  })
})

/**
 * Whether a process with exactly this name is running.
 * @param name - process name, without a path.
 * @returns whether `pgrep -x` found it.
 */
function isRunning(name: string): boolean {
  return spawnSync('pgrep', ['-x', name], { stdio: 'ignore' }).status === 0
}

describe('macOS real-machine launch (R03.4, R03.8)', () => {
  it.skipIf(process.platform !== 'darwin')(
    'starts a system application bundle through launch and leaves it running',
    async () => {
      const application = ['/System/Applications/Utilities/Terminal.app', '/Applications/Utilities/Terminal.app'].find(
        (candidate) => existsSync(candidate),
      )
      expect(application, 'this macOS host has no Terminal.app to launch').toBeDefined()
      if (application === undefined) return

      const workspace = temporaryDirectory()
      // Observe the real helper's exit code without changing what launch runs:
      // the injected spawn is Node's own `spawn`, plus one `exit` listener.
      const exits: (number | null)[] = []
      const platform = createDarwinPlatform({
        spawn: (command, args, options) => {
          const child = spawn(command, args, options)
          child.once('exit', (code) => exits.push(code))
          return child
        },
      })

      // `launch` settles when the `open` helper has started, not when it exits
      // (R03.8), so wait for both the exit code the probe measured and the
      // application process it should have created.
      await platform.launch(application, [], workspace)
      await vi.waitFor(
        () => {
          expect(exits, `open did not exit with 0 for ${application}`).toEqual([0])
        },
        { timeout: 20_000, interval: 100 },
      )

      const processName = application.slice(application.lastIndexOf('/') + 1, -'.app'.length)
      await vi.waitFor(
        () => {
          expect(isRunning(processName), `${application} is not running after launch`).toBe(true)
        },
        { timeout: 20_000, interval: 250 },
      )
    },
    30_000,
  )
})
