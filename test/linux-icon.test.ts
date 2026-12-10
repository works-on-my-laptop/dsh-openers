/**
 * Linux program icon tests (R03.10, R03.11).
 *
 * The resolver is driven through an injected POSIX filesystem and environment,
 * so the whole lookup — `.desktop` parsing, XDG directory search, largest-size
 * choice, media type — is covered on any host. The adapter and route tests reuse
 * that fixture; the final describe is the real-machine half and runs only on
 * Linux, where a real `/usr/share/applications` entry must find its icon in the
 * system directories.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { ICON_ROUTE, mount } from '../src/host'
import {
  createLinuxPlatform,
  DEFAULT_XDG_DATA_DIRECTORIES,
  type DesktopIconFileSystem,
  type ProgramIcon,
  readDesktopIcon,
  readDesktopIconName,
  XDG_PIXMAPS_DIRECTORY,
} from '../src/host/platform'
import { createHostContext, request, routeAt } from './support/host'

const ENTRY_PATH = '/usr/share/applications/demo.desktop'
const DATA_HOME = '/home/demo/.local/share'
const DATA_HOME_ICONS = posix.join(DATA_HOME, 'icons')
const SYSTEM_DATA = '/usr/share'
const SYSTEM_ICONS = posix.join(SYSTEM_DATA, 'icons')
const ICON_NAME = 'demo'

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-linux-icon-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop()
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  }
})

/** One `.desktop` content with the given `Icon=` value. */
function desktopEntry(icon: string): string {
  return ['[Desktop Entry]', 'Name=Demo', 'Exec=/usr/bin/demo %F', `Icon=${icon}`, ''].join('\n')
}

/**
 * Build a PNG with a valid signature and IHDR so its dimensions can be read. The
 * trailing marker byte tells otherwise identical fixtures apart.
 */
function pngBytes(width: number, height: number, marker = 0): Uint8Array {
  const bytes = new Uint8Array(25)
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0)
  const view = new DataView(bytes.buffer)
  view.setUint32(8, 13)
  bytes.set([0x49, 0x48, 0x44, 0x52], 12)
  view.setUint32(16, width)
  view.setUint32(20, height)
  bytes[24] = marker
  return bytes
}

/** Encode one SVG fixture. */
function svgBytes(body: string): Uint8Array {
  return new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" ${body}></svg>`)
}

interface FileSystemLayout {
  readonly files: Readonly<Record<string, string | Uint8Array>>
  readonly directories?: Readonly<Record<string, readonly string[]>>
}

/** Build the injected filesystem from plain path maps. */
function createFileSystem(layout: FileSystemLayout): DesktopIconFileSystem {
  const files = new Map<string, string | Uint8Array>(Object.entries(layout.files))
  const directories = new Map<string, readonly string[]>(Object.entries(layout.directories ?? {}))
  return {
    readFile(path) {
      const file = files.get(path)
      if (file === undefined) throw new Error(`ENOENT: ${path}`)
      return typeof file === 'string' ? new TextEncoder().encode(file) : file
    },
    readDirectory(path) {
      const entries = directories.get(path)
      if (entries === undefined) throw new Error(`ENOENT: ${path}`)
      return entries
    },
  }
}

/** The fixtures of one theme in one data directory. */
function themeLayout(
  base: string,
  theme: string,
  sizes: readonly string[],
): Readonly<Record<string, readonly string[]>> {
  return {
    [posix.join(base, 'icons')]: [theme],
    [posix.join(base, 'icons', theme)]: sizes,
  }
}

/** Compare a `ProgramIcon` to the expected media type and bytes. */
function expectIcon(icon: ProgramIcon | null, mediaType: string, bytes: Uint8Array): void {
  expect(icon).not.toBeNull()
  if (icon === null) throw new Error('expected an icon')
  expect(icon.mediaType).toBe(mediaType)
  expect([...icon.bytes]).toEqual([...bytes])
}

describe('desktop entry Icon parsing (R03.10)', () => {
  it('reads Icon from the Desktop Entry group only', () => {
    const content = ['[Desktop Entry]', 'Name=Demo', 'Icon=demo', '', '[Desktop Action new-window]', 'Icon=other'].join(
      '\n',
    )

    expect(readDesktopIconName(content)).toBe('demo')
    expect(readDesktopIconName('[Desktop Action new-window]\nIcon=other\n')).toBeNull()
  })

  it('keeps the first Icon and applies the format escapes', () => {
    expect(readDesktopIconName('[Desktop Entry]\nIcon=my\\sicon\nIcon=second\n')).toBe('my icon')
  })

  it('returns null for an empty or missing Icon', () => {
    expect(readDesktopIconName('[Desktop Entry]\nIcon=\n')).toBeNull()
    expect(readDesktopIconName('[Desktop Entry]\nName=Demo\n')).toBeNull()
    expect(readDesktopIconName('')).toBeNull()
  })
})

describe('Linux program icon lookup (R03.10)', () => {
  it('uses an absolute Icon= path directly and reports the matching media type', () => {
    const png = pngBytes(24, 24)
    const svg = svgBytes('viewBox="0 0 32 32"')
    const fileSystem = createFileSystem({
      files: {
        [ENTRY_PATH]: desktopEntry('/opt/demo/icon.png'),
        '/opt/demo/icon.png': png,
      },
    })

    expectIcon(readDesktopIcon(ENTRY_PATH, { fileSystem, env: {} }), 'image/png', png)

    const svgFileSystem = createFileSystem({
      files: {
        [ENTRY_PATH]: desktopEntry('/opt/demo/icon.svg'),
        '/opt/demo/icon.svg': svg,
      },
    })

    expectIcon(readDesktopIcon(ENTRY_PATH, { fileSystem: svgFileSystem, env: {} }), 'image/svg+xml', svg)
  })

  it('answers null for an absolute Icon= with an unaccepted or missing file', () => {
    const xpm = new TextEncoder().encode('/* XPM */')
    const xpmFileSystem = createFileSystem({
      files: {
        [ENTRY_PATH]: desktopEntry('/opt/demo/icon.xpm'),
        '/opt/demo/icon.xpm': xpm,
      },
    })
    const missingFileSystem = createFileSystem({
      files: { [ENTRY_PATH]: desktopEntry('/opt/demo/missing.png') },
    })

    expect(readDesktopIcon(ENTRY_PATH, { fileSystem: xpmFileSystem, env: {} })).toBeNull()
    expect(readDesktopIcon(ENTRY_PATH, { fileSystem: missingFileSystem, env: {} })).toBeNull()
  })

  it('searches the XDG_DATA_HOME icons tree and picks the largest png', () => {
    const small = pngBytes(48, 48, 0x48)
    const large = pngBytes(256, 256, 0xff)
    const fileSystem = createFileSystem({
      files: {
        [ENTRY_PATH]: desktopEntry(ICON_NAME),
        [posix.join(DATA_HOME_ICONS, 'hicolor', '48x48', 'apps', 'demo.png')]: small,
        [posix.join(DATA_HOME_ICONS, 'hicolor', '256x256', 'apps', 'demo.png')]: large,
      },
      directories: themeLayout(DATA_HOME, 'hicolor', ['48x48', '256x256']),
    })

    expectIcon(readDesktopIcon(ENTRY_PATH, { fileSystem, env: { XDG_DATA_HOME: DATA_HOME } }), 'image/png', large)
  })

  it('picks an SVG over a smaller PNG by the size its viewBox declares', () => {
    const png = pngBytes(48, 48)
    const svg = svgBytes('viewBox="0 0 64 64"')
    const fileSystem = createFileSystem({
      files: {
        [ENTRY_PATH]: desktopEntry(ICON_NAME),
        [posix.join(DATA_HOME_ICONS, 'hicolor', 'scalable', 'apps', 'demo.png')]: png,
        [posix.join(DATA_HOME_ICONS, 'hicolor', 'scalable', 'apps', 'demo.svg')]: svg,
      },
      directories: themeLayout(DATA_HOME, 'hicolor', ['scalable']),
    })

    expectIcon(readDesktopIcon(ENTRY_PATH, { fileSystem, env: { XDG_DATA_HOME: DATA_HOME } }), 'image/svg+xml', svg)
  })

  it('measures an SVG by its width and height attributes when there is no viewBox', () => {
    const png = pngBytes(64, 64)
    const svg = svgBytes('width="96px" height="96px"')
    const fileSystem = createFileSystem({
      files: {
        [ENTRY_PATH]: desktopEntry(ICON_NAME),
        [posix.join(DATA_HOME_ICONS, 'hicolor', 'scalable', 'apps', 'demo.png')]: png,
        [posix.join(DATA_HOME_ICONS, 'hicolor', 'scalable', 'apps', 'demo.svg')]: svg,
      },
      directories: themeLayout(DATA_HOME, 'hicolor', ['scalable']),
    })

    expectIcon(readDesktopIcon(ENTRY_PATH, { fileSystem, env: { XDG_DATA_HOME: DATA_HOME } }), 'image/svg+xml', svg)
  })

  it('treats an SVG with no usable dimension as size zero and leaves a measured PNG ahead', () => {
    const png = pngBytes(16, 16)
    const svg = svgBytes('')
    const fileSystem = createFileSystem({
      files: {
        [ENTRY_PATH]: desktopEntry(ICON_NAME),
        [posix.join(DATA_HOME_ICONS, 'hicolor', 'scalable', 'apps', 'demo.png')]: png,
        [posix.join(DATA_HOME_ICONS, 'hicolor', 'scalable', 'apps', 'demo.svg')]: svg,
      },
      directories: themeLayout(DATA_HOME, 'hicolor', ['scalable']),
    })

    expectIcon(readDesktopIcon(ENTRY_PATH, { fileSystem, env: { XDG_DATA_HOME: DATA_HOME } }), 'image/png', png)
  })

  it('searches XDG_DATA_HOME before XDG_DATA_DIRS when the sizes tie', () => {
    const local = pngBytes(48, 48, 0x01)
    const system = pngBytes(48, 48, 0x02)
    const fileSystem = createFileSystem({
      files: {
        [ENTRY_PATH]: desktopEntry(ICON_NAME),
        [posix.join(DATA_HOME_ICONS, 'hicolor', '48x48', 'apps', 'demo.png')]: local,
        [posix.join(SYSTEM_ICONS, 'hicolor', '48x48', 'apps', 'demo.png')]: system,
      },
      directories: {
        ...themeLayout(DATA_HOME, 'hicolor', ['48x48']),
        ...themeLayout(SYSTEM_DATA, 'hicolor', ['48x48']),
      },
    })

    expectIcon(readDesktopIcon(ENTRY_PATH, { fileSystem, env: { XDG_DATA_HOME: DATA_HOME } }), 'image/png', local)
  })

  it('falls back to the default data directories when XDG_DATA_DIRS is unset or empty', () => {
    const png = pngBytes(48, 48)
    const fileSystem = createFileSystem({
      files: {
        [ENTRY_PATH]: desktopEntry(ICON_NAME),
        [posix.join(SYSTEM_ICONS, 'hicolor', '48x48', 'apps', 'demo.png')]: png,
      },
      directories: themeLayout(SYSTEM_DATA, 'hicolor', ['48x48']),
    })

    expect(DEFAULT_XDG_DATA_DIRECTORIES).toEqual(['/usr/local/share', '/usr/share'])
    expectIcon(readDesktopIcon(ENTRY_PATH, { fileSystem, env: {} }), 'image/png', png)
    expectIcon(readDesktopIcon(ENTRY_PATH, { fileSystem, env: { XDG_DATA_DIRS: '' } }), 'image/png', png)
  })

  it('splits XDG_DATA_DIRS on colons and ignores empty and relative entries', () => {
    const png = pngBytes(32, 32)
    const fileSystem = createFileSystem({
      files: {
        [ENTRY_PATH]: desktopEntry(ICON_NAME),
        [posix.join('/opt/share', 'icons', 'hicolor', '32x32', 'apps', 'demo.png')]: png,
      },
      directories: themeLayout('/opt/share', 'hicolor', ['32x32']),
    })

    expectIcon(
      readDesktopIcon(ENTRY_PATH, {
        fileSystem,
        env: { XDG_DATA_DIRS: ':/opt/share:relative/share:' },
      }),
      'image/png',
      png,
    )
  })

  it('falls back to /usr/share/pixmaps after every XDG directory', () => {
    const png = pngBytes(64, 64)
    const fileSystem = createFileSystem({
      files: {
        [ENTRY_PATH]: desktopEntry(ICON_NAME),
        [posix.join(XDG_PIXMAPS_DIRECTORY, 'demo.png')]: png,
      },
    })

    expectIcon(readDesktopIcon(ENTRY_PATH, { fileSystem, env: {} }), 'image/png', png)
  })

  it('answers null when no accepted file exists, and never reads xpm', () => {
    const fileSystem = createFileSystem({
      files: {
        [ENTRY_PATH]: desktopEntry(ICON_NAME),
        [posix.join(XDG_PIXMAPS_DIRECTORY, 'demo.xpm')]: new TextEncoder().encode('/* XPM */'),
      },
    })

    expect(readDesktopIcon(ENTRY_PATH, { fileSystem, env: {} })).toBeNull()
  })

  it('answers null for an unreadable entry, a missing Icon key, or a name with a separator', () => {
    const missingEntry = createFileSystem({ files: {} })
    const noIcon = createFileSystem({ files: { [ENTRY_PATH]: '[Desktop Entry]\nExec=/usr/bin/demo\n' } })
    const traversal = createFileSystem({ files: { [ENTRY_PATH]: desktopEntry('../../etc/passwd') } })

    expect(readDesktopIcon(ENTRY_PATH, { fileSystem: missingEntry, env: {} })).toBeNull()
    expect(readDesktopIcon(ENTRY_PATH, { fileSystem: noIcon, env: {} })).toBeNull()
    expect(readDesktopIcon(ENTRY_PATH, { fileSystem: traversal, env: {} })).toBeNull()
  })
})

describe('Linux adapter program icon (R03.10, R03.11)', () => {
  it('extracts the icon named by a .desktop target through the injected environment and filesystem', async () => {
    const svg = svgBytes('viewBox="0 0 48 48"')
    const fileSystem = createFileSystem({
      files: {
        [ENTRY_PATH]: desktopEntry(ICON_NAME),
        [posix.join(DATA_HOME_ICONS, 'hicolor', '48x48', 'apps', 'demo.svg')]: svg,
      },
      directories: themeLayout(DATA_HOME, 'hicolor', ['48x48']),
    })
    const platform = createLinuxPlatform({ env: { XDG_DATA_HOME: DATA_HOME }, iconFileSystem: fileSystem })

    const icon = await platform.extractProgramIcon(ENTRY_PATH)

    expectIcon(icon, 'image/svg+xml', svg)
  })

  it('answers no icon for a target that is not a .desktop entry', async () => {
    const forbiddenFiles: DesktopIconFileSystem = {
      readFile: () => {
        throw new Error('a non-desktop target must not read icon files')
      },
      readDirectory: () => {
        throw new Error('a non-desktop target must not search icon directories')
      },
    }
    const platform = createLinuxPlatform({ env: {}, iconFileSystem: forbiddenFiles })

    await expect(platform.extractProgramIcon('/usr/bin/demo')).resolves.toBeNull()
  })

  it('answers no icon when the desktop entry names no icon file', async () => {
    const fileSystem = createFileSystem({ files: { [ENTRY_PATH]: desktopEntry(ICON_NAME) } })
    const platform = createLinuxPlatform({ env: {}, iconFileSystem: fileSystem })

    await expect(platform.extractProgramIcon(ENTRY_PATH)).resolves.toBeNull()
  })
})

describe('Linux program icon at the icon route (R03.10, R03.11)', () => {
  const ENTRIES = {
    headerButton: 'flat',
    heroButton: 'flat',
    sessionHeader: 'menu',
    workspaceRow: 'menu',
  } as const

  /**
   * Mount the host with the real Linux adapter. The entry is a real temporary
   * file so the icon cache can stat it; its contents come from the injected
   * filesystem, which also holds the icon candidates.
   */
  function mountWithEntry(
    icon: string,
    files: Readonly<Record<string, string | Uint8Array>>,
    directories?: Readonly<Record<string, readonly string[]>>,
  ) {
    const directory = temporaryDirectory()
    const entryPath = join(directory, 'demo.desktop')
    writeFileSync(entryPath, desktopEntry(icon), 'utf8')
    const configPath = join(directory, 'settings.json')
    const document = {
      version: 1,
      revision: 3,
      openers: [{ id: 'demo', name: 'Demo', exe: entryPath, args: ['{path}'], icon: null, enabled: true }],
      entries: ENTRIES,
    }
    writeFileSync(configPath, `${JSON.stringify(document, null, 2)}\n`, 'utf8')
    const fileSystem = createFileSystem({
      files: { [entryPath]: desktopEntry(icon), ...files },
      ...(directories === undefined ? {} : { directories }),
    })
    const platform = createLinuxPlatform({ env: { XDG_DATA_HOME: DATA_HOME }, iconFileSystem: fileSystem })
    const host = createHostContext()
    mount(host.ctx, { configPath, platform, iconCacheDirectory: join(directory, 'icons') })
    return { host }
  }

  it('serves the icon bytes with the SVG media type', async () => {
    const svg = svgBytes('viewBox="0 0 48 48"')
    const { host } = mountWithEntry(
      ICON_NAME,
      {
        [posix.join(DATA_HOME_ICONS, 'hicolor', 'scalable', 'apps', 'demo.svg')]: svg,
      },
      themeLayout(DATA_HOME, 'hicolor', ['scalable']),
    )

    const { response, bytes } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/demo`,
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('image/svg+xml')
    expect(response.headers['content-security-policy']).toBe("script-src 'none'")
    expect([...bytes()]).toEqual([...svg])
  })

  it('answers the not-configured 404 the Client renders as the generic glyph when no icon is found', async () => {
    const { host } = mountWithEntry(ICON_NAME, {})

    const { response, body } = await request(routeAt(host.routes, ICON_ROUTE), {
      method: 'GET',
      url: `${ICON_ROUTE}/demo`,
    })

    expect(response.statusCode).toBe(404)
    expect(JSON.parse(body())).toMatchObject({ code: 'icon-not-configured' })
  })
})

describe('Linux real-machine program icon (R03.10)', () => {
  // The ubuntu runner has no desktop session, but /usr/share/applications and
  // the system icon directories are complete. Finding no icon for any real
  // entry is a failure, not a skip: that is exactly what this evidence is for.
  it.skipIf(process.platform !== 'linux')(
    'finds the icon a real /usr/share/applications entry names in the system icon directories',
    async () => {
      const directory = '/usr/share/applications'
      const entries = readdirSync(directory)
        .filter((name) => name.endsWith('.desktop'))
        .sort()
        .map((name) => join(directory, name))
      expect(entries.length, `no .desktop files under ${directory}`).toBeGreaterThan(0)

      const named = entries.flatMap((entry) => {
        try {
          const icon = readDesktopIconName(readFileSync(entry, 'utf8'))
          return icon === null || posix.isAbsolute(icon) ? [] : [{ entry, icon }]
        } catch {
          return []
        }
      })
      expect(
        named.length,
        `no .desktop entry under ${directory} names an icon in the XDG search space`,
      ).toBeGreaterThan(0)

      const platform = createLinuxPlatform()
      let sample: { entry: string; icon: ProgramIcon } | undefined
      for (const candidate of named) {
        const icon = await platform.extractProgramIcon(candidate.entry)
        if (icon !== null) {
          sample = { entry: candidate.entry, icon }
          break
        }
      }
      if (sample === undefined) {
        throw new Error(`the adapter found no icon file for any of the ${named.length} named icons under ${directory}`)
      }

      expect(sample.icon.bytes.byteLength, `${sample.entry} yielded empty icon bytes`).toBeGreaterThan(0)
      expect(['image/png', 'image/svg+xml']).toContain(sample.icon.mediaType)
      if (sample.icon.mediaType === 'image/png') {
        expect([...sample.icon.bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      } else {
        expect(Buffer.from(sample.icon.bytes).toString('utf8')).toContain('<svg')
      }
    },
    20_000,
  )
})
