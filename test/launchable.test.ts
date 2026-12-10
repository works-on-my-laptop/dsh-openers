import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import en from '../locale/en.json'
import zh from '../locale/zh.json'
import { argsIgnoredForBundle } from '../src/client/opener-form'
import { mount } from '../src/host'
import {
  createDarwinPlatform,
  createLinuxPlatform,
  createPlatform,
  createWindowsPlatform,
  type Platform,
} from '../src/host/platform'
import { createFakePlatform, createHostContext, request, routeAt } from './support/host'

const OPENERS_ROUTE = '/dsh-openers/openers'
const CONFIG_ROUTE = '/dsh-openers/config'
const ENTRIES = {
  headerButton: 'flat',
  heroButton: 'flat',
  sessionHeader: 'menu',
  workspaceRow: 'menu',
} as const

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-launchable-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop()
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  }
})

function writeConfig(configPath: string, openers: readonly unknown[] = []): void {
  writeFileSync(
    configPath,
    `${JSON.stringify({ version: 1, revision: 3, openers, entries: ENTRIES }, null, 2)}\n`,
    'utf8',
  )
}

/** Mount the real routes against a temporary config and an injected platform. */
function mountWith(platform: Platform, openers: readonly unknown[] = []) {
  const directory = temporaryDirectory()
  const configPath = join(directory, 'settings.json')
  writeConfig(configPath, openers)
  const host = createHostContext()
  mount(host.ctx, { configPath, platform })
  return { routes: host.routes, configPath }
}

/** Send one opener draft to the real POST route. */
function postOpener(routes: readonly DshHost.Route[], overrides: Record<string, unknown> = {}) {
  const body = {
    revision: 3,
    name: 'VS Code',
    exe: 'C:\\apps\\Code.exe',
    args: ['{path}'],
    icon: null,
    enabled: true,
    ...overrides,
  }
  return request(routeAt(routes, OPENERS_ROUTE), {
    method: 'POST',
    url: OPENERS_ROUTE,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body),
  })
}

describe('opener validation uses platform launchability (R03.3)', () => {
  const APPLICATION = '/Applications/Visual Studio Code.app'

  it('saves a macOS .app bundle that this platform can launch', async () => {
    const { platform } = createFakePlatform({
      kind: 'darwin',
      pathSemantics: 'posix',
      directories: [APPLICATION],
      launchable: [APPLICATION],
    })
    const { routes } = mountWith(platform)

    const { response, body } = await postOpener(routes, { exe: APPLICATION })

    expect(response.statusCode).toBe(201)
    expect(JSON.parse(body())).toMatchObject({
      opener: { exe: APPLICATION, available: true },
    })
  })

  it('reports a missing path and an existing but unlaunchable path with different reasons and messages', async () => {
    const WINDOWS_EXE = '/opt/from-windows/Code.exe'
    const { platform } = createFakePlatform({
      kind: 'darwin',
      pathSemantics: 'posix',
      files: [WINDOWS_EXE],
      notLaunchable: [WINDOWS_EXE],
    })
    const { routes, configPath } = mountWith(platform)

    const missing = await postOpener(routes, { exe: '/opt/missing/Code' })
    const unlaunchable = await postOpener(routes, { exe: WINDOWS_EXE })

    expect(missing.response.statusCode).toBe(400)
    expect(JSON.parse(missing.body())).toMatchObject({
      code: 'invalid-opener',
      details: { field: 'exe', reason: 'not-found' },
    })
    expect(unlaunchable.response.statusCode).toBe(400)
    expect(JSON.parse(unlaunchable.body())).toMatchObject({
      code: 'invalid-opener',
      details: { field: 'exe', reason: 'not-launchable' },
    })
    expect(JSON.parse(missing.body()).message).not.toBe(JSON.parse(unlaunchable.body()).message)
    // Neither rejection wrote a document.
    expect(JSON.parse(readFileSync(configPath, 'utf8'))).toMatchObject({ revision: 3, openers: [] })
  })

  it("loads another platform's config and marks only the unlaunchable opener unavailable", async () => {
    const MAC_EXE = '/usr/local/bin/code'
    const WINDOWS_EXE = 'C:\\apps\\Code.exe'
    const { platform } = createFakePlatform({
      kind: 'darwin',
      pathSemantics: 'posix',
      files: [MAC_EXE],
    })
    const { routes } = mountWith(platform, [
      { id: 'mac', name: 'macOS Code', exe: MAC_EXE, args: ['{path}'], icon: null, enabled: true },
      { id: 'windows', name: 'Windows Code', exe: WINDOWS_EXE, args: [], icon: null, enabled: true },
    ])

    const { response, body } = await request(routeAt(routes, CONFIG_ROUTE), { method: 'GET' })

    expect(response.statusCode).toBe(200)
    const view = JSON.parse(body()) as { revision: number; openers: readonly { id: string; available: boolean }[] }
    expect(view.revision).toBe(3)
    expect(view.openers).toEqual([
      expect.objectContaining({ id: 'mac', available: true }),
      expect.objectContaining({ id: 'windows', available: false }),
    ])
  })

  it('reports the Host platform kind in the config view (R03.1)', async () => {
    const { platform } = createFakePlatform({ kind: 'darwin', pathSemantics: 'posix' })
    const { routes } = mountWith(platform)

    const { response, body } = await request(routeAt(routes, CONFIG_ROUTE), { method: 'GET' })

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(body())).toMatchObject({ platform: 'darwin' })
  })
})

/** Send one opener edit to the real PUT route. */
function putOpener(routes: readonly DshHost.Route[], id: string, overrides: Record<string, unknown> = {}) {
  const body = {
    revision: 3,
    name: 'VS Code',
    exe: '/Applications/Visual Studio Code.app',
    args: ['{path}'],
    icon: null,
    enabled: true,
    ...overrides,
  }
  return request(routeAt(routes, OPENERS_ROUTE), {
    method: 'PUT',
    url: `${OPENERS_ROUTE}/${encodeURIComponent(id)}`,
    headers: { 'content-type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body),
  })
}

describe('macOS bundle argument warning (R03.5)', () => {
  const APPLICATION = '/Applications/Visual Studio Code.app'
  const EXECUTABLE = '/usr/local/bin/code'

  it('saves a bundle with a non-empty template and marks the ignored arguments', async () => {
    const { platform } = createFakePlatform({
      kind: 'darwin',
      pathSemantics: 'posix',
      directories: [APPLICATION],
      launchable: [APPLICATION],
    })
    const { routes } = mountWith(platform)

    const { response, body } = await postOpener(routes, { exe: APPLICATION, args: ['{path}', '--reuse-window'] })

    expect(response.statusCode).toBe(201)
    expect(JSON.parse(body())).toMatchObject({
      opener: { exe: APPLICATION, args: ['{path}', '--reuse-window'] },
      argsIgnored: true,
    })
  })

  it('marks the ignored arguments on an edit too', async () => {
    const { platform } = createFakePlatform({
      kind: 'darwin',
      pathSemantics: 'posix',
      directories: [APPLICATION],
      launchable: [APPLICATION],
    })
    const { routes } = mountWith(platform, [
      { id: 'bundle', name: 'VS Code', exe: APPLICATION, args: [], icon: null, enabled: true },
    ])

    const { response, body } = await putOpener(routes, 'bundle')

    expect(response.statusCode).toBe(200)
    expect(JSON.parse(body())).toMatchObject({ opener: { id: 'bundle' }, argsIgnored: true })
  })

  it('does not mark a bundle with an empty template', async () => {
    const { platform } = createFakePlatform({
      kind: 'darwin',
      pathSemantics: 'posix',
      directories: [APPLICATION],
      launchable: [APPLICATION],
    })
    const { routes } = mountWith(platform)

    const { response, body } = await postOpener(routes, { exe: APPLICATION, args: [] })

    expect(response.statusCode).toBe(201)
    expect(JSON.parse(body())).not.toHaveProperty('argsIgnored')
  })

  it('does not mark a regular executable, whose template still applies', async () => {
    const { platform } = createFakePlatform({
      kind: 'darwin',
      pathSemantics: 'posix',
      files: [EXECUTABLE],
    })
    const { routes } = mountWith(platform)

    const { response, body } = await postOpener(routes, { exe: EXECUTABLE, args: ['{path}'] })

    expect(response.statusCode).toBe(201)
    expect(JSON.parse(body())).not.toHaveProperty('argsIgnored')
  })

  it('does not mark a .app directory on a platform that does not use bundles', async () => {
    const { platform } = createFakePlatform({
      kind: 'linux',
      pathSemantics: 'posix',
      directories: [APPLICATION],
      launchable: [APPLICATION],
    })
    const { routes } = mountWith(platform)

    const { response, body } = await postOpener(routes, { exe: APPLICATION, args: ['{path}'] })

    expect(response.statusCode).toBe(201)
    expect(JSON.parse(body())).not.toHaveProperty('argsIgnored')
  })

  it('reaches the same conclusion as the Client form warning for every saved target (R03.5)', async () => {
    const WINDOWS_APP_FILE = 'C:\\apps\\Editor.app'
    const windowsAppFile = createFakePlatform({ files: [WINDOWS_APP_FILE] })
    const bundle = (kind: 'darwin' | 'linux') =>
      createFakePlatform({
        kind,
        pathSemantics: 'posix',
        directories: [APPLICATION],
        launchable: [APPLICATION],
      })
    const darwinExecutable = createFakePlatform({ kind: 'darwin', pathSemantics: 'posix', files: [EXECUTABLE] })

    const cases = [
      { platform: bundle('darwin').platform, exe: APPLICATION, args: ['{path}'], expected: true },
      { platform: bundle('darwin').platform, exe: APPLICATION, args: [], expected: false },
      { platform: darwinExecutable.platform, exe: EXECUTABLE, args: ['{path}'], expected: false },
      { platform: bundle('linux').platform, exe: APPLICATION, args: ['{path}'], expected: false },
      { platform: windowsAppFile.platform, exe: WINDOWS_APP_FILE, args: ['{path}'], expected: false },
    ]

    for (const target of cases) {
      const { routes } = mountWith(target.platform)
      const { response, body } = await postOpener(routes, { exe: target.exe, args: target.args })

      expect(response.statusCode, target.exe).toBe(201)
      const hostIgnored = (JSON.parse(body()) as { argsIgnored?: boolean }).argsIgnored === true
      const clientIgnored = argsIgnoredForBundle(
        { exe: target.exe, argsText: target.args.join('\n') },
        target.platform.kind,
      )
      expect(hostIgnored, `Host marker for ${target.exe}`).toBe(target.expected)
      expect(clientIgnored, `Client warning for ${target.exe}`).toBe(target.expected)
      expect(clientIgnored, `agreement for ${target.exe}`).toBe(hostIgnored)
    }
  })
})

describe('localized reasons (R03.3)', () => {
  it('ships different copy for not-found and not-launchable in both languages', () => {
    expect(en['openers.error.reason.not-launchable']).not.toBe(en['openers.error.reason.not-found'])
    expect(zh['openers.error.reason.not-launchable']).not.toBe(zh['openers.error.reason.not-found'])
    expect(en['openers.error.reason.not-launchable']).not.toBe('')
    expect(zh['openers.error.reason.not-launchable']).not.toBe('')
  })
})

describe('platform launchability rules (R03.2)', () => {
  it('keeps the Windows rule: an existing regular file is launchable and a directory is not', () => {
    const directory = temporaryDirectory()
    const file = join(directory, 'Code.exe')
    writeFileSync(file, '', 'utf8')
    const platform = createWindowsPlatform()

    expect(platform.isLaunchable(file)).toBe(true)
    expect(platform.isLaunchable(directory)).toBe(false)
    expect(platform.isLaunchable(join(directory, 'missing.exe'))).toBe(false)
    expect(platform.exists(directory)).toBe(true)
    expect(platform.exists(join(directory, 'missing.exe'))).toBe(false)
  })

  it('launches macOS regular files and .app bundles, and nothing else', () => {
    const APPLICATION = '/Applications/Code.app'
    const EXECUTABLE = '/usr/local/bin/code'
    const platform = createDarwinPlatform({
      isFile: (path) => path === EXECUTABLE,
      isDirectory: (path) => path === APPLICATION || path === '/Applications/Plain Folder',
    })

    expect(platform.isLaunchable(APPLICATION)).toBe(true)
    expect(platform.isLaunchable(EXECUTABLE)).toBe(true)
    expect(platform.isLaunchable('/Applications/Plain Folder')).toBe(false)
    expect(platform.isLaunchable('/Applications/Missing.app')).toBe(false)
    expect(platform.isAbsolute('/Applications/Code.app')).toBe(true)
    expect(platform.isAbsolute('Applications/Code.app')).toBe(false)
  })

  it('requires the executable bit for a Linux regular file', () => {
    const path = '/usr/local/bin/tool'
    const executable = createLinuxPlatform({
      isFile: (candidate) => candidate === path,
      exists: (candidate) => candidate === path,
      isExecutable: () => true,
    })
    const plain = createLinuxPlatform({
      isFile: (candidate) => candidate === path,
      exists: (candidate) => candidate === path,
      isExecutable: () => false,
    })

    expect(executable.isLaunchable(path)).toBe(true)
    expect(plain.isLaunchable(path)).toBe(false)
    expect(plain.exists(path)).toBe(true)
    expect(plain.isLaunchable('/usr/local/bin/missing')).toBe(false)
    expect(executable.isAbsolute('/usr/local/bin/tool')).toBe(true)
    expect(executable.isAbsolute('usr/local/bin/tool')).toBe(false)
  })

  it('does not treat a Linux directory as launchable even with the executable bit', () => {
    const directory = '/usr/local/share'
    const platform = createLinuxPlatform({
      isFile: () => false,
      isDirectory: (path) => path === directory,
      isExecutable: () => true,
    })

    expect(platform.isLaunchable(directory)).toBe(false)
  })

  it.skipIf(process.platform === 'win32')('reads the Linux executable bit from the filesystem by default', () => {
    const directory = temporaryDirectory()
    const tool = join(directory, 'tool')
    writeFileSync(tool, '', 'utf8')
    const platform = createLinuxPlatform()

    chmodSync(tool, 0o644)
    expect(platform.isLaunchable(tool)).toBe(false)
    chmodSync(tool, 0o755)
    expect(platform.isLaunchable(tool)).toBe(true)
  })

  it('finds a real .app directory launchable through the default filesystem checks', () => {
    const directory = temporaryDirectory()
    const application = join(directory, 'Demo.app')
    mkdirSync(application)
    const platform = createDarwinPlatform()

    expect(platform.isLaunchable(application)).toBe(true)
  })
})

describe('platform selection (R03.1)', () => {
  it('maps win32, darwin, and linux to their own adapters', () => {
    expect(createPlatform('win32').kind).toBe('windows')
    expect(createPlatform('darwin').kind).toBe('darwin')
    expect(createPlatform('linux').kind).toBe('linux')
  })

  it('falls back to unsupported for another platform without claiming Windows-only support', async () => {
    const platform = createPlatform('freebsd')

    expect(platform.kind).toBe('unsupported')
    expect(platform.isLaunchable('/usr/local/bin/code')).toBe(false)
    expect(platform.exists('/usr/local/bin/code')).toBe(false)

    const launchMessage = await platform.launch('/usr/local/bin/code', [], '/tmp').then(
      () => '',
      (error: Error) => error.message,
    )
    expect(launchMessage).toContain('freebsd')
    expect(launchMessage).not.toContain('Windows only')
    expect(launchMessage).not.toContain('supports Windows')

    const openConfigMessage = await platform.openConfig('/tmp/config').then(
      () => '',
      (error: Error) => error.message,
    )
    expect(openConfigMessage).toContain('freebsd')
    expect(openConfigMessage).not.toContain('Windows only')
    expect(openConfigMessage).not.toContain('supports Windows')
  })

  it('selects from process.platform when the caller passes no identifier', () => {
    const expected =
      process.platform === 'win32'
        ? 'windows'
        : process.platform === 'darwin'
          ? 'darwin'
          : process.platform === 'linux'
            ? 'linux'
            : 'unsupported'

    expect(createPlatform().kind).toBe(expected)
  })
})

describe('fake platform launchability (test seam)', () => {
  it('models a path that exists but cannot be launched', () => {
    const path = 'C:\\apps\\Tool.exe'
    const { platform } = createFakePlatform({ files: [path], notLaunchable: [path] })

    expect(platform.exists(path)).toBe(true)
    expect(platform.isLaunchable(path)).toBe(false)
  })

  it('models a launchable target that is not a regular file', () => {
    const application = 'C:\\Apps\\Tool.app'
    const { platform } = createFakePlatform({ directories: [application], launchable: [application] })

    expect(platform.exists(application)).toBe(true)
    expect(platform.isLaunchable(application)).toBe(true)
  })
})
