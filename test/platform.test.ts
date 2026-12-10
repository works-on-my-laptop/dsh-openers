import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildCommandLine,
  createPlatform,
  createWindowsPlatform,
  extractWindowsExeIcon,
  ICON_EXE_ENV,
  ICON_OUT_ENV,
  type IconSpawnFn,
  type IconSpawnOptions,
  LAUNCH_ARGS,
  LAUNCH_COMMAND_ENV,
  LAUNCH_CWD_ENV,
  LAUNCH_ENV_ENV,
  LAUNCH_HELPER_FAILED_EXIT,
  launchEnvironment,
  PlatformUnsupportedError,
  type ProcessOptions,
  type SpawnFn,
} from '../src/host/platform'

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-platform-'))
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
  exit?: (code: number | null) => void
  error?: (error: Error) => void
}

function createSpawnSeam() {
  const calls: RecordedSpawn[] = []
  const controls: SpawnControl[] = []
  const unref = vi.fn()
  const spawn: SpawnFn = (command, args, options) => {
    calls.push({ command, args, options })
    const control: SpawnControl = {}
    controls.push(control)
    return {
      once(event: 'spawn' | 'exit' | 'error', listener: (value?: unknown) => void) {
        if (event === 'spawn') control.spawn = listener as () => void
        else if (event === 'exit') control.exit = listener as (code: number | null) => void
        else control.error = listener as (error: Error) => void
        return undefined
      },
      unref,
    }
  }
  return { spawn, calls, controls, unref }
}

const ENV: NodeJS.ProcessEnv = {
  PATH: 'C:\\bin',
  HOME: 'C:\\Users\\demo',
  SSH_AUTH_SOCK: '/tmp/agent.sock',
  GITHUB_TOKEN: 'ghp_example',
  OPENAI_API_KEY: 'sk-example',
  DB_PASSWORD: 'not-a-real-password',
  AWS_SECRET_ACCESS_KEY: 'not-a-real-secret',
}

describe('Windows launcher (R01.13, R02.12)', () => {
  const EXE = 'C:\\Program Files\\Code\\Code.exe'
  const CWD = 'C:\\workspace\\demo'
  const ARGV = [CWD, '--reuse-window']

  it('starts the opener through a constant PowerShell helper outside the Host Job', async () => {
    const { spawn, calls, controls } = createSpawnSeam()
    const platform = createWindowsPlatform({ spawn, env: ENV })

    const launched = platform.launch(EXE, ARGV, CWD)
    controls[0]?.exit?.(0)
    await launched

    expect(calls).toHaveLength(1)
    const call = calls[0]
    if (call === undefined) throw new Error('expected one spawn call')
    expect(call.command).toBe('powershell.exe')
    expect(call.args).toEqual(LAUNCH_ARGS)
    expect(call.args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-Command'])
    expect(call.args[3]).toContain("([wmiclass]'Win32_Process').Create")
    expect(call.args.join('\n')).not.toContain(EXE)
    expect(call.args.join('\n')).not.toContain(CWD)
    expect(call.args.join('\n')).not.toContain('--reuse-window')
    expect(call.options.cwd).toBe(CWD)
    expect(call.options.stdio).toBe('ignore')
    expect(call.options.windowsHide).toBe(true)
    expect(Object.keys(call.options).sort()).toEqual(['cwd', 'env', 'stdio', 'windowsHide'])
    expect(call.options).not.toHaveProperty('shell')

    const environment = call.options.env
    expect(environment[LAUNCH_CWD_ENV]).toBe(CWD)
    expect(environment[LAUNCH_COMMAND_ENV]).toBe(buildCommandLine(EXE, ARGV))
    const serializedEnvironment = environment[LAUNCH_ENV_ENV]
    if (serializedEnvironment === undefined) throw new Error('expected the filtered environment JSON')
    expect(JSON.parse(serializedEnvironment)).toEqual([
      'PATH=C:\\bin',
      'HOME=C:\\Users\\demo',
      'SSH_AUTH_SOCK=/tmp/agent.sock',
    ])
  })

  it('hands the helper an environment without credentials and keeps SSH_AUTH_SOCK', async () => {
    const { spawn, calls, controls } = createSpawnSeam()
    const platform = createWindowsPlatform({ spawn, env: ENV })

    const launched = platform.launch('C:\\apps\\Code.exe', ['C:\\workspace'], 'C:\\workspace')
    controls[0]?.exit?.(0)
    await launched

    const environment = calls[0]?.options.env
    expect(environment).toBeDefined()
    if (environment === undefined) throw new Error('expected a launch environment')
    expect(environment.PATH).toBe('C:\\bin')
    expect(environment.HOME).toBe('C:\\Users\\demo')
    expect(environment.SSH_AUTH_SOCK).toBe('/tmp/agent.sock')
    for (const credential of ['GITHUB_TOKEN', 'OPENAI_API_KEY', 'DB_PASSWORD', 'AWS_SECRET_ACCESS_KEY']) {
      expect(environment).not.toHaveProperty(credential)
    }
    const serializedEnvironment = environment[LAUNCH_ENV_ENV]
    if (serializedEnvironment === undefined) throw new Error('expected the filtered environment JSON')
    expect(serializedEnvironment).not.toContain('GITHUB_TOKEN')
    expect(serializedEnvironment).toContain('SSH_AUTH_SOCK=/tmp/agent.sock')
  })

  it('falls back to a direct detached spawn when the helper cannot start', async () => {
    const { spawn, calls, controls, unref } = createSpawnSeam()
    const platform = createWindowsPlatform({ spawn, env: ENV })

    const launched = platform.launch(EXE, ARGV, CWD)
    controls[0]?.error?.(new Error('spawn ENOENT'))
    await vi.waitFor(() => expect(controls).toHaveLength(2))
    controls[1]?.spawn?.()
    await launched

    expect(calls).toHaveLength(2)
    const fallback = calls[1]
    if (fallback === undefined) throw new Error('expected a fallback spawn')
    expect(fallback.command).toBe(EXE)
    expect(fallback.args).toEqual(ARGV)
    expect(fallback.options.cwd).toBe(CWD)
    expect(fallback.options.detached).toBe(true)
    expect(fallback.options.stdio).toBe('ignore')
    expect(fallback.options.windowsHide).toBe(false)
    expect(fallback.options).not.toHaveProperty('shell')
    expect(unref).toHaveBeenCalledTimes(1)
  })

  it('falls back when the helper reports that it could not run', async () => {
    const { spawn, calls, controls } = createSpawnSeam()
    const platform = createWindowsPlatform({ spawn, env: ENV })

    const launched = platform.launch(EXE, ARGV, CWD)
    controls[0]?.exit?.(LAUNCH_HELPER_FAILED_EXIT)
    await vi.waitFor(() => expect(controls).toHaveLength(2))
    controls[1]?.spawn?.()
    await launched

    expect(calls).toHaveLength(2)
    expect(calls[1]?.command).toBe(EXE)
    expect(calls[1]?.args).toEqual(ARGV)
  })

  it.each([
    [2, 'denied access'],
    [3, 'denied access'],
    [9, 'does not exist'],
    [21, 'WMI code 21'],
  ] as const)('reports WMI code %i as a launch failure without falling back', async (code, message) => {
    const { spawn, calls, controls } = createSpawnSeam()
    const platform = createWindowsPlatform({ spawn, env: ENV })

    const launched = platform.launch(EXE, [], CWD)
    controls[0]?.exit?.(code)
    await expect(launched).rejects.toThrow(message)

    expect(calls).toHaveLength(1)
  })

  it('reports a helper that ended without an exit code instead of falling back', async () => {
    const { spawn, calls, controls } = createSpawnSeam()
    const platform = createWindowsPlatform({ spawn, env: ENV })

    const launched = platform.launch(EXE, [], CWD)
    controls[0]?.exit?.(null)
    await expect(launched).rejects.toThrow('without an exit code')

    expect(calls).toHaveLength(1)
  })

  it('rejects and does not unref when the fallback cannot start', async () => {
    const { spawn, controls, unref } = createSpawnSeam()
    const platform = createWindowsPlatform({ spawn, env: ENV })

    const launched = platform.launch('C:\\missing.exe', [], 'C:\\workspace')
    controls[0]?.error?.(new Error('spawn ENOENT in helper'))
    await vi.waitFor(() => expect(controls).toHaveLength(2))
    controls[1]?.error?.(new Error('spawn ENOENT'))
    await expect(launched).rejects.toThrow('spawn ENOENT')

    expect(unref).not.toHaveBeenCalled()
  })

  it('validates absolute paths with Windows rules and stats real directories and files', () => {
    const directory = temporaryDirectory()
    const file = join(directory, 'Code.exe')
    writeFileSync(file, '', 'utf8')
    const platform = createWindowsPlatform({ env: ENV })

    expect(platform.isAbsolute('C:\\apps\\Code.exe')).toBe(true)
    expect(platform.isAbsolute('apps\\Code.exe')).toBe(false)
    expect(platform.isDirectory(directory)).toBe(true)
    expect(platform.isDirectory(file)).toBe(false)
    expect(platform.isFile(file)).toBe(true)
    expect(platform.isFile(directory)).toBe(false)
    expect(platform.isFile(join(directory, 'missing.exe'))).toBe(false)
  })
})

describe('Windows open-config (R01.24, R01.18, R02.7)', () => {
  const CONFIG_DIRECTORY = 'C:\\Users\\demo\\.dsh\\plugins\\dsh-openers'

  it('opens the config folder through PowerShell without building a shell command string', async () => {
    const { spawn, calls, controls } = createSpawnSeam()
    const platform = createWindowsPlatform({ spawn, env: ENV })

    const opened = platform.openConfig(CONFIG_DIRECTORY)
    controls[0]?.spawn?.()
    await opened

    expect(calls).toHaveLength(1)
    const call = calls[0]
    if (call === undefined) throw new Error('expected one spawn call')
    expect(call.command).toBe('powershell.exe')
    expect(call.args).toEqual([
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      'Start-Process -FilePath $env:DSH_OPENERS_CONFIG_DIR',
    ])
    expect(call.args.join(' ')).not.toContain(CONFIG_DIRECTORY)
    expect(call.args.join(' ')).not.toContain("'")
    expect(call.options.env.DSH_OPENERS_CONFIG_DIR).toBe(CONFIG_DIRECTORY)
    expect(call.options.cwd).toBe(CONFIG_DIRECTORY)
    expect(call.options.windowsHide).toBe(true)
    expect(call.options).not.toHaveProperty('shell')
  })

  it('hands the config folder through the environment, not the argument list', async () => {
    const { spawn, calls, controls } = createSpawnSeam()
    const platform = createWindowsPlatform({ spawn, env: ENV })

    const opened = platform.openConfig(CONFIG_DIRECTORY)
    controls[0]?.spawn?.()
    await opened

    expect(calls[0]?.options.env).not.toHaveProperty('GITHUB_TOKEN')
  })

  it('rejects when PowerShell cannot start', async () => {
    const { spawn, controls } = createSpawnSeam()
    const platform = createWindowsPlatform({ spawn, env: ENV })

    const opened = platform.openConfig(CONFIG_DIRECTORY)
    controls[0]?.error?.(new Error('spawn ENOENT'))
    await expect(opened).rejects.toThrow('spawn ENOENT')
  })
})

describe('launch environment', () => {
  it('strips credential variables and keeps the rest', () => {
    const environment = launchEnvironment(ENV)

    expect(environment).toEqual({ PATH: 'C:\\bin', HOME: 'C:\\Users\\demo', SSH_AUTH_SOCK: '/tmp/agent.sock' })
  })
})

describe('non-Windows platforms (R01.20)', () => {
  it.each(['darwin', 'linux'] as const)('refuses to launch on %s with an unsupported failure', async (name) => {
    const platform = createPlatform(name)
    expect(platform.kind).toBe(name)

    await expect(platform.launch('C:\\apps\\Code.exe', [], 'C:\\workspace')).rejects.toBeInstanceOf(
      PlatformUnsupportedError,
    )
    await expect(platform.launch('/Applications/Code.app', [], '/workspace')).rejects.toMatchObject({
      code: 'unsupported',
      message: expect.stringContaining(name),
    })
  })

  it('refuses to open the config folder on an unsupported platform', async () => {
    const platform = createPlatform('darwin')

    await expect(platform.openConfig('/Users/demo/.dsh/plugins/dsh-openers')).rejects.toBeInstanceOf(
      PlatformUnsupportedError,
    )
    await expect(platform.openConfig('/Users/demo/.dsh/plugins/dsh-openers')).rejects.toMatchObject({
      code: 'unsupported',
      message: expect.stringContaining('darwin'),
    })
  })

  it('selects the Windows adapter for win32', () => {
    expect(createPlatform('win32').kind).toBe('windows')
  })

  it('reports no program icon instead of crashing when extraction is unsupported', async () => {
    await expect(createPlatform('darwin').extractProgramIcon('/Applications/Code.app')).resolves.toBeNull()
    await expect(createPlatform('linux').extractProgramIcon('/usr/bin/code')).resolves.toBeNull()
  })
})

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03])

interface RecordedIconSpawn {
  command: string
  args: readonly string[]
  options: IconSpawnOptions
}

/** A fake extraction spawn: it may write the requested PNG and then report an exit. */
function createIconSpawn(
  outcome: { readonly exitCode?: number | null; readonly bytes?: Uint8Array; readonly failWith?: Error } = {},
) {
  const calls: RecordedIconSpawn[] = []
  const spawn: IconSpawnFn = (command, args, options) => {
    calls.push({ command, args, options })
    const output = options.env[ICON_OUT_ENV]
    if (output !== undefined && outcome.bytes !== undefined) writeFileSync(output, outcome.bytes)
    const child = {
      once(event: 'exit' | 'error', listener: (value?: number | Error | null) => void) {
        if (event === 'exit' && outcome.failWith === undefined) {
          queueMicrotask(() => (listener as (code: number | null) => void)(outcome.exitCode ?? 0))
        }
        if (event === 'error' && outcome.failWith !== undefined) {
          queueMicrotask(() => (listener as (error: Error) => void)(outcome.failWith as Error))
        }
        return undefined
      },
    }
    return child as unknown as ReturnType<IconSpawnFn>
  }
  return { spawn, calls }
}

function firstIconCall(calls: readonly RecordedIconSpawn[]): RecordedIconSpawn {
  const call = calls[0]
  if (call === undefined) throw new Error('expected one icon spawn call')
  return call
}

describe('Windows exe icon extraction (R01.12, R01.20)', () => {
  const EXE = 'C:\\apps\\Code.exe'

  it('spawns PowerShell with an argument array and passes the exe path through the environment', async () => {
    const directory = temporaryDirectory()
    const { spawn, calls } = createIconSpawn({ bytes: PNG_BYTES })

    const bytes = await extractWindowsExeIcon(EXE, {
      spawn,
      env: ENV,
      createTemporaryDirectory: () => directory,
    })

    expect(bytes === null ? null : [...bytes]).toEqual([...PNG_BYTES])
    const call = firstIconCall(calls)
    expect(call.command).toBe('powershell.exe')
    expect(call.args.slice(0, 3)).toEqual(['-NoProfile', '-NonInteractive', '-Command'])
    expect(call.args[3]).toContain('ExtractAssociatedIcon')
    expect(call.args.join(' ')).not.toContain(EXE)
    expect(call.options.env[ICON_EXE_ENV]).toBe(EXE)
    expect(call.options.env[ICON_OUT_ENV]).toBe(join(directory, 'icon.png'))
    expect(call.options.env.PATH).toBe('C:\\bin')
    expect(call.options.stdio).toBe('ignore')
    expect(call.options.windowsHide).toBe(true)
    expect(existsSync(directory)).toBe(false)
  })

  it.each([
    ['a non-zero exit', { exitCode: 1 }],
    ['a process error', { failWith: new Error('spawn ENOENT') }],
    ['no output file', { exitCode: 0 }],
    ['output that is not a PNG', { exitCode: 0, bytes: new Uint8Array([1, 2, 3]) }],
  ] as const)('answers null after %s', async (_case, outcome) => {
    const { spawn, calls } = createIconSpawn(outcome)

    await expect(
      extractWindowsExeIcon(EXE, { spawn, env: ENV, createTemporaryDirectory: () => temporaryDirectory() }),
    ).resolves.toBeNull()
    expect(calls).toHaveLength(1)
  })

  it('is exposed on the Windows platform and extracts through the injected spawn seam', async () => {
    const { spawn } = createIconSpawn({ bytes: PNG_BYTES })
    const platform = createWindowsPlatform({ env: ENV, iconSpawn: spawn })

    const icon = await platform.extractProgramIcon(EXE)
    expect(icon === null ? null : [...icon.bytes]).toEqual([...PNG_BYTES])
    expect(icon?.mediaType).toBe('image/png')
  })
})
