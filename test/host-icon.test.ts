import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ICON_PREVIEW_ROUTE, ICON_ROUTE, mount } from '../src/host'
import type { Platform, ProgramIcon } from '../src/host/platform'
import type { ConfigDocument, Entries, Opener } from '../src/shared/config'
import { createFakePlatform, createHostContext, request, routeAt } from './support/host'

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03])
const ICO_BYTES = new Uint8Array([0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10])
const EXE_PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x10, 0x20, 0x30])
const SVG_BYTES = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1"/></svg>')
const EXE_PNG_ICON: ProgramIcon = { bytes: EXE_PNG_BYTES, mediaType: 'image/png' }
const EXE_SVG_ICON: ProgramIcon = { bytes: SVG_BYTES, mediaType: 'image/svg+xml' }

const ENTRIES: Entries = {
  headerButton: 'flat',
  heroButton: 'flat',
  sessionHeader: 'menu',
  workspaceRow: 'menu',
}

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-icon-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop()
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  }
})

function writeSettings(configPath: string, openers: readonly Opener[]): void {
  const document: ConfigDocument = { version: 1, revision: 3, openers, entries: ENTRIES }
  writeFileSync(configPath, `${JSON.stringify(document, null, 2)}\n`, 'utf8')
}

function openerWith(icon: string | null, id = 'editor'): Opener {
  return { id, name: id, exe: 'C:\\apps\\Editor.exe', args: ['{path}'], icon, enabled: true }
}

describe('icon media types (R01.12)', () => {
  it.each([
    ['icon.png', 'image/png'],
    ['icon.jpg', 'image/jpeg'],
    ['icon.jpeg', 'image/jpeg'],
    ['icon.webp', 'image/webp'],
    ['icon.svg', 'image/svg+xml'],
    ['icon.ico', 'image/x-icon'],
    ['ICON.SVG', 'image/svg+xml'],
  ])('serves %s as %s', async (fileName, mediaType) => {
    const directory = temporaryDirectory()
    const iconPath = join(directory, fileName)
    writeFileSync(iconPath, PNG_BYTES)
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerWith(iconPath)])
    const { platform } = createFakePlatform({ files: ['C:\\apps\\Editor.exe', iconPath] })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform })

    const { response } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/editor`,
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe(mediaType)
  })
})

describe('GET /dsh-openers/icon/:id', () => {
  it('serves the configured image bytes with no-store caching', async () => {
    const directory = temporaryDirectory()
    const iconPath = join(directory, 'icon.png')
    writeFileSync(iconPath, PNG_BYTES)
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerWith(iconPath)])
    const { platform } = createFakePlatform({ files: ['C:\\apps\\Editor.exe', iconPath] })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform })

    const route = routeAt(host.routes, ICON_ROUTE)
    expect(route.kind).toBe('prefix')
    const { response, bytes } = await request(route, { method: 'GET', url: `${ICON_ROUTE}/editor` })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('image/png')
    expect(response.headers['cache-control']).toBe('no-store')
    expect([...bytes()]).toEqual([...PNG_BYTES])
  })

  it('adds the SVG security headers and nothing scriptable', async () => {
    const directory = temporaryDirectory()
    const iconPath = join(directory, 'icon.svg')
    writeFileSync(iconPath, SVG_BYTES)
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerWith(iconPath)])
    const { platform } = createFakePlatform({ files: ['C:\\apps\\Editor.exe', iconPath] })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform })

    const { response, bytes } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/editor`,
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('image/svg+xml')
    expect(response.headers['content-security-policy']).toBe("script-src 'none'")
    expect(response.headers['x-content-type-options']).toBe('nosniff')
    expect([...bytes()]).toEqual([...SVG_BYTES])
  })

  it('answers 404 when the opener has no configured icon', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerWith(null)])
    const { platform } = createFakePlatform({ files: ['C:\\apps\\Editor.exe'] })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform })

    const { response, body } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/editor`,
    })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'icon-not-configured' })
  })

  it('answers 404 for an unknown opener', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerWith(null, 'editor')])
    const { platform } = createFakePlatform({ files: ['C:\\apps\\Editor.exe'] })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform })

    const { response, body } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/missing`,
    })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'opener-not-found' })
  })

  it('answers 404 when the configured icon cannot be read', async () => {
    const directory = temporaryDirectory()
    const iconPath = join(directory, 'icon.png')
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerWith(iconPath)])
    const { platform } = createFakePlatform({ files: ['C:\\apps\\Editor.exe', iconPath] })
    const host = createHostContext()
    mount(host.ctx, {
      configPath,
      platform,
      iconFileSystem: {
        readFile: () => {
          throw new Error('EACCES: permission denied')
        },
      },
    })

    const { response, body } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/editor`,
    })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'icon-unreadable' })
  })

  it('answers 404 for a configured path that is not an image', async () => {
    const directory = temporaryDirectory()
    const iconPath = join(directory, 'icon.txt')
    writeFileSync(iconPath, 'not an image')
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerWith(iconPath)])
    const { platform } = createFakePlatform({ files: ['C:\\apps\\Editor.exe', iconPath] })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform })

    const { response, body } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/editor`,
    })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'icon-unsupported' })
  })

  it('answers 404 for a request target below the route that names no icon', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerWith(null)])
    const { platform } = createFakePlatform({ files: ['C:\\apps\\Editor.exe'] })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform })

    const route = routeAt(host.routes, ICON_ROUTE)
    for (const url of [ICON_ROUTE, `${ICON_ROUTE}/`, `${ICON_ROUTE}/a/b`]) {
      const { response } = await request(route, { method: 'GET', url })
      expect(response.statusCode).toBe(404)
    }
  })

  it.each([401, 403] as const)('answers %i before reading anything when the trust fence rejects', async (status) => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerWith(null)])
    const { platform } = createFakePlatform({ files: ['C:\\apps\\Editor.exe'] })
    const host = createHostContext(status)
    mount(host.ctx, { configPath, platform })

    const { response, body } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/editor`,
    })

    expect(response.statusCode).toBe(status)
    expect(JSON.parse(body())).toMatchObject({ code: status === 401 ? 'unauthorized' : 'forbidden' })
  })

  it('rejects a non-GET method with an allow header', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerWith(null)])
    const { platform } = createFakePlatform({ files: ['C:\\apps\\Editor.exe'] })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform })

    const { response, body } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'POST',
      url: `${ICON_ROUTE}/editor`,
    })

    expect(response.statusCode).toBe(405)
    expect(response.headers.allow).toBe('GET')
    expect(JSON.parse(body())).toMatchObject({ code: 'method-not-allowed' })
  })

  it('unregisters the icon route when the plugin effects are disposed', () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    const { platform } = createFakePlatform({ files: [] })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform })
    expect(host.routes.some((route) => route.path === ICON_ROUTE)).toBe(true)

    host.disposeAll()

    expect(host.routes.some((route) => route.path === ICON_ROUTE)).toBe(false)
  })
})

function openerAt(exe: string, icon: string | null, id = 'editor'): Opener {
  return { id, name: id, exe, args: ['{path}'], icon, enabled: true }
}

describe('icon chain (R01.12)', () => {
  it('serves the exe icon when the opener has no custom icon', async () => {
    const directory = temporaryDirectory()
    const exePath = join(directory, 'Editor.exe')
    writeFileSync(exePath, 'exe')
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerAt(exePath, null)])
    const { platform, iconExtractions } = createFakePlatform({
      files: [exePath],
      extractProgramIcon: async () => EXE_PNG_ICON,
    })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform, iconCacheDirectory: join(directory, 'icons') })

    const { response, bytes } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/editor`,
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('image/png')
    expect([...bytes()]).toEqual([...EXE_PNG_BYTES])
    expect(iconExtractions).toEqual([exePath])
  })

  it('falls back to the exe icon when the configured custom icon cannot be read', async () => {
    const directory = temporaryDirectory()
    const exePath = join(directory, 'Editor.exe')
    writeFileSync(exePath, 'exe')
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerAt(exePath, join(directory, 'missing.png'))])
    const { platform, iconExtractions } = createFakePlatform({
      files: [exePath],
      extractProgramIcon: async () => EXE_PNG_ICON,
    })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform, iconCacheDirectory: join(directory, 'icons') })

    const { response, bytes } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/editor`,
    })

    expect(response.statusCode).toBe(200)
    expect([...bytes()]).toEqual([...EXE_PNG_BYTES])
    expect(iconExtractions).toEqual([exePath])
  })

  it('answers 404 with the custom icon reason when neither source yields bytes', async () => {
    const directory = temporaryDirectory()
    const exePath = join(directory, 'Editor.exe')
    writeFileSync(exePath, 'exe')
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerAt(exePath, join(directory, 'missing.png'))])
    const { platform } = createFakePlatform({ files: [exePath] })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform, iconCacheDirectory: join(directory, 'icons') })

    const { response, body } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/editor`,
    })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'icon-unreadable' })
  })

  it('serves a cached exe icon on the second request without extracting again', async () => {
    const directory = temporaryDirectory()
    const exePath = join(directory, 'Editor.exe')
    writeFileSync(exePath, 'exe')
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerAt(exePath, null)])
    const { platform, iconExtractions } = createFakePlatform({
      files: [exePath],
      extractProgramIcon: async () => EXE_PNG_ICON,
    })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform, iconCacheDirectory: join(directory, 'icons') })
    const route = routeAt(host.routes, ICON_ROUTE)

    const first = await request(route, { method: 'GET', url: `${ICON_ROUTE}/editor` })
    const second = await request(route, { method: 'GET', url: `${ICON_ROUTE}/editor` })

    expect(first.response.statusCode).toBe(200)
    expect(second.response.statusCode).toBe(200)
    expect([...second.bytes()]).toEqual([...EXE_PNG_BYTES])
    expect(iconExtractions).toEqual([exePath])
  })

  it('serves an extracted SVG with its media type and the SVG hardening headers', async () => {
    const directory = temporaryDirectory()
    const exePath = join(directory, 'Editor.exe')
    const iconPath = join(directory, 'tool.exe')
    writeFileSync(exePath, 'exe')
    writeFileSync(iconPath, 'tool')
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerAt(exePath, iconPath)])
    const { platform } = createFakePlatform({
      files: [exePath, iconPath],
      extractProgramIcon: async () => EXE_SVG_ICON,
    })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform, iconCacheDirectory: join(directory, 'icons') })

    const { response, bytes } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/editor`,
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('image/svg+xml')
    expect(response.headers['content-security-policy']).toBe("script-src 'none'")
    expect(response.headers['x-content-type-options']).toBe('nosniff')
    expect([...bytes()]).toEqual([...SVG_BYTES])
  })

  it.each(['darwin', 'linux'] as const)('answers 204 for a configured .exe icon on %s (R03.12)', async (kind) => {
    const directory = temporaryDirectory()
    const exePath = join(directory, 'Editor.exe')
    const iconPath = join(directory, 'tool.exe')
    writeFileSync(exePath, 'exe')
    writeFileSync(iconPath, 'tool')
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerAt(exePath, iconPath)])
    const { platform, iconExtractions } = createFakePlatform({ kind, files: [exePath, iconPath] })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform, iconCacheDirectory: join(directory, 'icons') })

    const { response, body } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/editor`,
    })

    expect(response.statusCode).toBe(204)
    expect(response.headers['content-type']).toBeUndefined()
    expect(body()).toBe('')
    // "Not configured" still means the chain looks at the program icon; only its
    // absence turns into 204 instead of a 404.
    expect(iconExtractions).toEqual([exePath])
  })

  it.each(['darwin', 'linux'] as const)('falls through to the program icon on %s (R03.12)', async (kind) => {
    const directory = temporaryDirectory()
    const exePath = join(directory, 'Editor')
    const iconPath = join(directory, 'tool.exe')
    writeFileSync(exePath, 'exe')
    writeFileSync(iconPath, 'tool')
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerAt(exePath, iconPath)])
    const { platform } = createFakePlatform({
      kind,
      files: [exePath, iconPath],
      extractProgramIcon: async () => EXE_SVG_ICON,
    })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform, iconCacheDirectory: join(directory, 'icons') })

    const { response, bytes } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/editor`,
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('image/svg+xml')
    expect([...bytes()]).toEqual([...SVG_BYTES])
  })

  it('reaches the extractor for a .app bundle that is a directory (R03.9)', async () => {
    const directory = temporaryDirectory()
    const bundlePath = join(directory, 'Editor.app')
    mkdirSync(bundlePath)
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerAt(bundlePath, null)])
    const { platform, iconExtractions } = createFakePlatform({
      kind: 'darwin',
      directories: [bundlePath],
      launchable: [bundlePath],
      extractProgramIcon: async () => EXE_PNG_ICON,
    })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform, iconCacheDirectory: join(directory, 'icons') })

    const { response, bytes } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/editor`,
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('image/png')
    expect([...bytes()]).toEqual([...EXE_PNG_BYTES])
    expect(iconExtractions).toEqual([bundlePath])
  })

  it('keeps the 404 for an unconfigured icon on a non-Windows platform', async () => {
    const directory = temporaryDirectory()
    const exePath = join(directory, 'Editor.exe')
    writeFileSync(exePath, 'exe')
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerAt(exePath, null)])
    const { platform } = createFakePlatform({ kind: 'darwin', files: [exePath] })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform, iconCacheDirectory: join(directory, 'icons') })

    const { response, body } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/editor`,
    })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'icon-not-configured' })
  })

  it('keeps the 404 when a Windows .exe icon yields no bytes', async () => {
    const directory = temporaryDirectory()
    const exePath = join(directory, 'Editor.exe')
    const iconPath = join(directory, 'tool.exe')
    writeFileSync(exePath, 'exe')
    writeFileSync(iconPath, 'tool')
    const configPath = join(directory, 'settings.json')
    writeSettings(configPath, [openerAt(exePath, iconPath)])
    const { platform } = createFakePlatform({ files: [exePath, iconPath] })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform, iconCacheDirectory: join(directory, 'icons') })

    const { response, body } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/editor`,
    })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'icon-unreadable' })
  })
})

describe('GET /dsh-openers/icon-preview (R01.12)', () => {
  function previewUrl(exe: string, icon?: string): string {
    const params = new URLSearchParams({ exe })
    if (icon !== undefined) params.set('icon', icon)
    return `${ICON_PREVIEW_ROUTE}?${params.toString()}`
  }

  /**
   * Mount a preview-capable host. The callback writes the fixture files and
   * returns their paths, which also become the fake platform's existing files.
   */
  function previewHost<T extends Record<string, string>>(
    prepare: (directory: string) => T,
    options: {
      kind?: Platform['kind']
      extractProgramIcon?: (launchable: string) => Promise<ProgramIcon | null>
    } = {},
  ) {
    const directory = temporaryDirectory()
    const paths = prepare(directory)
    const configPath = join(directory, 'settings.json')
    const { platform, iconExtractions } = createFakePlatform({
      files: Object.values(paths),
      ...(options.kind === undefined ? {} : { kind: options.kind }),
      ...(options.extractProgramIcon === undefined ? {} : { extractProgramIcon: options.extractProgramIcon }),
    })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform, iconCacheDirectory: join(directory, 'icons') })
    return { directory, host, iconExtractions, paths }
  }

  it('serves a valid custom icon through the same route contract', async () => {
    const { host, paths } = previewHost((directory) => {
      const exe = join(directory, 'Editor.exe')
      const icon = join(directory, 'preview.png')
      writeFileSync(exe, 'exe')
      writeFileSync(icon, PNG_BYTES)
      return { exe, icon }
    })

    const route = routeAt(host.routes, ICON_PREVIEW_ROUTE)
    expect(route.kind).toBe('exact')
    const { response, bytes } = await request(route, {
      method: 'GET',
      url: previewUrl(paths.exe, paths.icon),
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('image/png')
    expect(response.headers['cache-control']).toBe('no-store')
    expect([...bytes()]).toEqual([...PNG_BYTES])
  })

  it('previews a configured .ico icon with its media type', async () => {
    const { host, paths } = previewHost((directory) => {
      const exe = join(directory, 'Editor.exe')
      const icon = join(directory, 'preview.ico')
      writeFileSync(exe, 'exe')
      writeFileSync(icon, ICO_BYTES)
      return { exe, icon }
    })

    const { response, bytes } = await request(routeAt(host.routes, ICON_PREVIEW_ROUTE), {
      method: 'GET',
      url: previewUrl(paths.exe, paths.icon),
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('image/x-icon')
    expect([...bytes()]).toEqual([...ICO_BYTES])
  })

  it('previews a configured .exe icon by extracting it', async () => {
    const { host, paths, iconExtractions } = previewHost(
      (directory) => {
        const exe = join(directory, 'Editor.exe')
        const icon = join(directory, 'tool.exe')
        writeFileSync(exe, 'exe')
        writeFileSync(icon, 'tool')
        return { exe, icon }
      },
      { extractProgramIcon: async () => EXE_PNG_ICON },
    )

    const { response, bytes } = await request(routeAt(host.routes, ICON_PREVIEW_ROUTE), {
      method: 'GET',
      url: previewUrl(paths.exe, paths.icon),
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('image/png')
    expect([...bytes()]).toEqual([...EXE_PNG_BYTES])
    expect(iconExtractions).toEqual([paths.icon])
  })

  it.each(['darwin', 'linux'] as const)(
    'treats a .exe icon source as unconfigured on %s and previews the program icon (R03.12)',
    async (kind) => {
      const { host, paths, iconExtractions } = previewHost(
        (directory) => {
          const exe = join(directory, 'Editor.exe')
          const icon = join(directory, 'tool.exe')
          writeFileSync(exe, 'exe')
          writeFileSync(icon, 'tool')
          return { exe, icon }
        },
        { kind, extractProgramIcon: async () => EXE_PNG_ICON },
      )

      const { response, bytes } = await request(routeAt(host.routes, ICON_PREVIEW_ROUTE), {
        method: 'GET',
        url: previewUrl(paths.exe, paths.icon),
      })

      expect(response.statusCode).toBe(200)
      expect(response.headers['content-type']).toBe('image/png')
      expect([...bytes()]).toEqual([...EXE_PNG_BYTES])
      // The `.exe` path itself is never extracted; the opener's program icon is.
      expect(iconExtractions).toEqual([paths.exe])
    },
  )

  it('previews a macOS .app bundle that is a directory (R03.9)', async () => {
    const directory = temporaryDirectory()
    const bundle = join(directory, 'Editor.app')
    mkdirSync(bundle)
    const configPath = join(directory, 'settings.json')
    const { platform } = createFakePlatform({
      kind: 'darwin',
      directories: [bundle],
      launchable: [bundle],
      extractProgramIcon: async () => EXE_PNG_ICON,
    })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform, iconCacheDirectory: join(directory, 'icons') })

    const { response, bytes } = await request(routeAt(host.routes, ICON_PREVIEW_ROUTE), {
      method: 'GET',
      url: previewUrl(bundle),
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('image/png')
    expect([...bytes()]).toEqual([...EXE_PNG_BYTES])
  })

  it('answers 404 exe-not-launchable for an existing target this platform cannot launch', async () => {
    const directory = temporaryDirectory()
    const exe = join(directory, 'Editor.exe')
    writeFileSync(exe, 'exe')
    const configPath = join(directory, 'settings.json')
    const { platform } = createFakePlatform({ files: [exe], notLaunchable: [exe] })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform, iconCacheDirectory: join(directory, 'icons') })

    const { response, body } = await request(routeAt(host.routes, ICON_PREVIEW_ROUTE), {
      method: 'GET',
      url: previewUrl(exe),
    })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'exe-not-launchable' })
  })

  it('previews a path pasted with surrounding quotes', async () => {
    const { host, paths } = previewHost((directory) => {
      const exe = join(directory, 'Editor.exe')
      const icon = join(directory, 'preview.png')
      writeFileSync(exe, 'exe')
      writeFileSync(icon, PNG_BYTES)
      return { exe, icon }
    })

    const { response, bytes } = await request(routeAt(host.routes, ICON_PREVIEW_ROUTE), {
      method: 'GET',
      url: previewUrl(`"${paths.exe}"`, `'${paths.icon}'`),
    })

    expect(response.statusCode).toBe(200)
    expect([...bytes()]).toEqual([...PNG_BYTES])
  })

  it('adds the SVG security headers to a previewed SVG', async () => {
    const { host, paths } = previewHost((directory) => {
      const exe = join(directory, 'Editor.exe')
      const icon = join(directory, 'preview.svg')
      writeFileSync(exe, 'exe')
      writeFileSync(icon, SVG_BYTES)
      return { exe, icon }
    })

    const { response, bytes } = await request(routeAt(host.routes, ICON_PREVIEW_ROUTE), {
      method: 'GET',
      url: previewUrl(paths.exe, paths.icon),
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('image/svg+xml')
    expect(response.headers['content-security-policy']).toBe("script-src 'none'")
    expect(response.headers['x-content-type-options']).toBe('nosniff')
    expect([...bytes()]).toEqual([...SVG_BYTES])
  })

  it('previews the exe icon when no custom icon is entered', async () => {
    const { host, paths } = previewHost(
      (directory) => {
        const exe = join(directory, 'Editor.exe')
        writeFileSync(exe, 'exe')
        return { exe }
      },
      { extractProgramIcon: async () => EXE_PNG_ICON },
    )

    const { response, bytes } = await request(routeAt(host.routes, ICON_PREVIEW_ROUTE), {
      method: 'GET',
      url: previewUrl(paths.exe),
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('image/png')
    expect([...bytes()]).toEqual([...EXE_PNG_BYTES])
  })

  it('answers 404 when the exe query is missing', async () => {
    const { host } = previewHost(() => ({}))

    const { response, body } = await request(routeAt(host.routes, ICON_PREVIEW_ROUTE), {
      method: 'GET',
      url: previewUrl(''),
    })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'exe-missing' })
  })

  it('answers 404 for a missing exe file', async () => {
    const { directory, host } = previewHost(() => ({}))

    const { response, body } = await request(routeAt(host.routes, ICON_PREVIEW_ROUTE), {
      method: 'GET',
      url: previewUrl(join(directory, 'missing.exe')),
    })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'exe-not-found' })
  })

  it('answers 404 for an exe query that names no absolute path', async () => {
    const { host } = previewHost(() => ({}))

    const { response, body } = await request(routeAt(host.routes, ICON_PREVIEW_ROUTE), {
      method: 'GET',
      url: previewUrl('Editor.exe'),
    })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'exe-not-absolute' })
  })

  it('answers 404 for a relative icon query', async () => {
    const { host, paths } = previewHost((directory) => {
      const exe = join(directory, 'Editor.exe')
      writeFileSync(exe, 'exe')
      return { exe }
    })

    const { response, body } = await request(routeAt(host.routes, ICON_PREVIEW_ROUTE), {
      method: 'GET',
      url: previewUrl(paths.exe, 'icon.png'),
    })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'icon-not-absolute' })
  })

  it('answers 404 for a missing icon file', async () => {
    const { directory, host, paths } = previewHost((root) => {
      const exe = join(root, 'Editor.exe')
      writeFileSync(exe, 'exe')
      return { exe }
    })

    const { response, body } = await request(routeAt(host.routes, ICON_PREVIEW_ROUTE), {
      method: 'GET',
      url: previewUrl(paths.exe, join(directory, 'missing.png')),
    })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'icon-not-found' })
  })

  it('refuses to reflect a file whose extension is not an accepted icon type', async () => {
    const { host, paths } = previewHost((directory) => {
      const exe = join(directory, 'Editor.exe')
      const icon = join(directory, 'preview.txt')
      writeFileSync(exe, 'exe')
      writeFileSync(icon, 'not an image')
      return { exe, icon }
    })

    const { response, body } = await request(routeAt(host.routes, ICON_PREVIEW_ROUTE), {
      method: 'GET',
      url: previewUrl(paths.exe, paths.icon),
    })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'icon-unsupported' })
  })

  it('answers 404 when neither source yields an icon', async () => {
    const { host, paths } = previewHost((directory) => {
      const exe = join(directory, 'Editor.exe')
      writeFileSync(exe, 'exe')
      return { exe }
    })

    const { response, body } = await request(routeAt(host.routes, ICON_PREVIEW_ROUTE), {
      method: 'GET',
      url: previewUrl(paths.exe),
    })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'icon-not-configured' })
  })

  it.each([401, 403] as const)('answers %i before reading anything when the trust fence rejects', async (status) => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    const { platform } = createFakePlatform({ files: [] })
    const host = createHostContext(status)
    mount(host.ctx, { configPath, platform, iconCacheDirectory: join(directory, 'icons') })

    const { response, body } = await request(routeAt(host.routes, ICON_PREVIEW_ROUTE), {
      method: 'GET',
      url: previewUrl(join(directory, 'Editor.exe')),
    })

    expect(response.statusCode).toBe(status)
    expect(JSON.parse(body())).toMatchObject({ code: status === 401 ? 'unauthorized' : 'forbidden' })
  })

  it('rejects a non-GET method with an allow header', async () => {
    const { host, paths } = previewHost((directory) => {
      const exe = join(directory, 'Editor.exe')
      writeFileSync(exe, 'exe')
      return { exe }
    })

    const { response, body } = await request(routeAt(host.routes, ICON_PREVIEW_ROUTE), {
      method: 'POST',
      url: previewUrl(paths.exe),
    })

    expect(response.statusCode).toBe(405)
    expect(response.headers.allow).toBe('GET')
    expect(JSON.parse(body())).toMatchObject({ code: 'method-not-allowed' })
  })

  it('unregisters the preview route when the plugin effects are disposed', () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    const { platform } = createFakePlatform({ files: [] })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform, iconCacheDirectory: join(directory, 'icons') })
    expect(host.routes.some((route) => route.path === ICON_PREVIEW_ROUTE)).toBe(true)

    host.disposeAll()

    expect(host.routes.some((route) => route.path === ICON_PREVIEW_ROUTE)).toBe(false)
  })
})
