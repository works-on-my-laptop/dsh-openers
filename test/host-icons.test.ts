import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createIconCache, type ExeFileStat, type IconCache } from '../src/host/icon-cache'
import { createIconResolver, type IconFileSystem, type IconResolverOptions, iconMediaType } from '../src/host/icons'
import type { ProgramIcon } from '../src/host/platform'
import { ICON_EXTENSIONS } from '../src/shared/opener-fields'

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03])
const ICO_BYTES = new Uint8Array([0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x10, 0x10])
const EXE_PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x10, 0x20])
const EXE_PNG_ICON: ProgramIcon = { bytes: EXE_PNG_BYTES, mediaType: 'image/png' }
const EXE_SVG_BYTES = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1"/></svg>')
const EXE_SVG_ICON: ProgramIcon = { bytes: EXE_SVG_BYTES, mediaType: 'image/svg+xml' }
const EXE = 'C:\\apps\\Editor.exe'
const STAT: ExeFileStat = { mtimeMs: 1_700_000_000_000, size: 1024 }

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-chain-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop()
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  }
})

interface HarnessOptions {
  /** Custom icon files the fake reader can serve, keyed by path. */
  readonly files?: Readonly<Record<string, Uint8Array>>
  /** The exe version the fake stat reports; null means the exe is gone. */
  readonly stat?: ExeFileStat | null
  /** The extractor's answer; null means extraction failed. */
  readonly extracted?: ProgramIcon | null
  /** Per-path extractor override; takes precedence over `extracted` and `extractFails`. */
  readonly extract?: (path: string) => Promise<ProgramIcon | null>
  /** Raise from the extractor instead of answering. */
  readonly extractFails?: boolean
  /** Replace the cache, e.g. to make its writes fail. */
  readonly cache?: IconCache
}

/** Build a resolver with a real cache in a temporary directory and fake seams around it. */
function harness(options: HarnessOptions = {}) {
  const cacheDirectory = temporaryDirectory()
  const cache = options.cache ?? createIconCache({ directory: cacheDirectory })
  const extractions: string[] = []
  const fileSystem: IconFileSystem = {
    readFile: (path) => {
      const bytes = options.files?.[path]
      if (bytes === undefined) throw new Error(`ENOENT: ${path}`)
      return bytes
    },
  }
  const resolverOptions: IconResolverOptions = {
    iconCache: cache,
    fileSystem,
    readExeStat: () => (options.stat === undefined ? STAT : options.stat),
    extractProgramIcon: async (exe) => {
      extractions.push(exe)
      if (options.extract !== undefined) return options.extract(exe)
      if (options.extractFails === true) throw new Error('extraction exploded')
      return options.extracted ?? null
    },
  }
  const resolve = createIconResolver(resolverOptions)
  return { resolve, extractions, cacheDirectory, fileSystem }
}

describe('icon chain (R01.12)', () => {
  it('serves a valid custom icon and never asks the extractor', async () => {
    const icon = 'C:\\icons\\code.png'
    const { resolve, extractions } = harness({
      files: { [icon]: PNG_BYTES },
      extracted: EXE_PNG_ICON,
    })

    const result = await resolve({ icon, exe: EXE })

    expect(result).toEqual({ ok: true, image: { bytes: PNG_BYTES, mediaType: 'image/png' } })
    expect(extractions).toEqual([])
  })

  it('serves a configured .ico icon as image/x-icon without asking the extractor', async () => {
    const icon = 'C:\\icons\\code.ico'
    const { resolve, extractions } = harness({
      files: { [icon]: ICO_BYTES },
      extracted: EXE_PNG_ICON,
    })

    const result = await resolve({ icon, exe: EXE })

    expect(result).toEqual({ ok: true, image: { bytes: ICO_BYTES, mediaType: 'image/x-icon' } })
    expect(extractions).toEqual([])
  })

  it('extracts a configured .exe icon and serves it as PNG', async () => {
    const icon = 'C:\\icons\\tool.exe'
    const { resolve, extractions } = harness({ extracted: EXE_PNG_ICON })

    const result = await resolve({ icon, exe: EXE })

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected an icon')
    expect(result.image.mediaType).toBe('image/png')
    expect([...result.image.bytes]).toEqual([...EXE_PNG_BYTES])
    expect(extractions).toEqual([icon])
  })

  it('falls back to the opener exe icon when the configured .exe cannot be extracted', async () => {
    const icon = 'C:\\icons\\broken.exe'
    const { resolve, extractions } = harness({
      extract: async (path) => {
        if (path === icon) throw new Error('no icon resource')
        return EXE_PNG_ICON
      },
    })

    const result = await resolve({ icon, exe: EXE })

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected an icon')
    expect(result.image.mediaType).toBe('image/png')
    expect([...result.image.bytes]).toEqual([...EXE_PNG_BYTES])
    expect(extractions).toEqual([icon, EXE])
  })

  it('answers icon-unsupported for an extension outside the accepted set', async () => {
    const icon = 'C:\\icons\\code.txt'
    const { resolve } = harness({ files: { [icon]: new Uint8Array([1, 2, 3]) }, extracted: null })

    await expect(resolve({ icon, exe: EXE })).resolves.toEqual({ ok: false, reason: 'icon-unsupported' })
  })

  it('falls back to the exe icon when the configured extension is not an image', async () => {
    const icon = 'C:\\icons\\code.txt'
    const { resolve, extractions } = harness({
      files: { [icon]: new Uint8Array([1, 2, 3]) },
      extracted: EXE_PNG_ICON,
    })

    const result = await resolve({ icon, exe: EXE })

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected an icon')
    expect(result.image.mediaType).toBe('image/png')
    expect([...result.image.bytes]).toEqual([...EXE_PNG_BYTES])
    expect(extractions).toEqual([EXE])
  })

  it('falls back to the exe icon when the configured file cannot be read', async () => {
    const { resolve } = harness({ extracted: EXE_PNG_ICON })

    const result = await resolve({ icon: 'C:\\icons\\missing.png', exe: EXE })

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected an icon')
    expect([...result.image.bytes]).toEqual([...EXE_PNG_BYTES])
  })

  it('answers the custom-icon failure when neither source has an icon', async () => {
    const { resolve } = harness({ extracted: null })

    await expect(resolve({ icon: 'C:\\icons\\missing.png', exe: EXE })).resolves.toEqual({
      ok: false,
      reason: 'icon-unreadable',
    })
  })

  it('answers "not configured" when the opener has no custom icon and extraction fails', async () => {
    const { resolve } = harness({ extracted: null })

    await expect(resolve({ icon: null, exe: EXE })).resolves.toEqual({ ok: false, reason: 'icon-not-configured' })
  })

  it('serves the extracted PNG as image/png when there is no custom icon', async () => {
    const { resolve } = harness({ extracted: EXE_PNG_ICON })

    const result = await resolve({ icon: null, exe: EXE })

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected an icon')
    expect(result.image.mediaType).toBe('image/png')
    expect([...result.image.bytes]).toEqual([...EXE_PNG_BYTES])
  })

  it('serves an extracted SVG with the media type the extractor answered', async () => {
    const { resolve } = harness({ extracted: EXE_SVG_ICON })

    const result = await resolve({ icon: null, exe: EXE })

    expect(result).toEqual({ ok: true, image: { bytes: EXE_SVG_BYTES, mediaType: 'image/svg+xml' } })
  })

  it('serves a configured .exe icon with the extractor media type, not an assumed PNG', async () => {
    const icon = 'C:\\icons\\tool.exe'
    const { resolve } = harness({ extracted: EXE_SVG_ICON })

    const result = await resolve({ icon, exe: EXE })

    expect(result).toEqual({ ok: true, image: { bytes: EXE_SVG_BYTES, mediaType: 'image/svg+xml' } })
  })

  it('replays a cached SVG as SVG instead of relabelling it PNG', async () => {
    const { resolve, extractions } = harness({ extracted: EXE_SVG_ICON })

    const first = await resolve({ icon: null, exe: EXE })
    const second = await resolve({ icon: null, exe: EXE })

    const expected = { ok: true, image: { bytes: EXE_SVG_BYTES, mediaType: 'image/svg+xml' } }
    expect(first).toEqual(expected)
    expect(second).toEqual(expected)
    expect(extractions).toEqual([EXE])
  })

  it('treats a throwing extractor as no exe icon', async () => {
    const { resolve } = harness({ extractFails: true })

    await expect(resolve({ icon: null, exe: EXE })).resolves.toEqual({ ok: false, reason: 'icon-not-configured' })
  })

  it('treats extractor output that is not a PNG as no exe icon', async () => {
    const { resolve } = harness({ extracted: { bytes: new Uint8Array([1, 2, 3]), mediaType: 'image/png' } })

    await expect(resolve({ icon: null, exe: EXE })).resolves.toEqual({ ok: false, reason: 'icon-not-configured' })
  })

  it('does not extract for an exe whose file information is unavailable', async () => {
    const { resolve, extractions } = harness({ stat: null, extracted: EXE_PNG_ICON })

    await expect(resolve({ icon: null, exe: EXE })).resolves.toEqual({ ok: false, reason: 'icon-not-configured' })
    expect(extractions).toEqual([])
  })

  it('serves a cache hit without invoking the extractor again', async () => {
    const { resolve, extractions, cacheDirectory } = harness({ extracted: EXE_PNG_ICON })

    const first = await resolve({ icon: null, exe: EXE })
    const second = await resolve({ icon: null, exe: EXE })

    expect(first.ok).toBe(true)
    expect(second.ok).toBe(true)
    if (!first.ok || !second.ok) throw new Error('expected two icons')
    expect([...second.image.bytes]).toEqual([...first.image.bytes])
    expect(second.image.mediaType).toBe(first.image.mediaType)
    expect(extractions).toEqual([EXE])
    expect(readdirSync(cacheDirectory).filter((name) => name.endsWith('.png'))).toHaveLength(1)
  })

  it('misses the cache when the exe modification time or size changes', async () => {
    const cacheDirectory = temporaryDirectory()
    const cache = createIconCache({ directory: cacheDirectory })
    let stat = STAT
    const extractions: string[] = []
    const resolve = createIconResolver({
      iconCache: cache,
      readExeStat: () => stat,
      extractProgramIcon: async (exe) => {
        extractions.push(exe)
        return EXE_PNG_ICON
      },
    })

    await resolve({ icon: null, exe: EXE })
    stat = { ...STAT, mtimeMs: STAT.mtimeMs + 5 }
    await resolve({ icon: null, exe: EXE })
    stat = { ...STAT, size: STAT.size + 1 }
    await resolve({ icon: null, exe: EXE })

    expect(extractions).toEqual([EXE, EXE, EXE])
  })

  it('still serves extracted bytes when the cache cannot store them', async () => {
    const failingCache: IconCache = {
      read: () => null,
      readImage: () => null,
      write: () => {
        throw new Error('disk full')
      },
    }
    const { resolve } = harness({ extracted: EXE_PNG_ICON, cache: failingCache })

    const result = await resolve({ icon: null, exe: EXE })

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected an icon')
    expect([...result.image.bytes]).toEqual([...EXE_PNG_BYTES])
  })
})

describe('icon extension list (R02.11)', () => {
  it('serves a media type for every accepted extension except exe', () => {
    for (const extension of ICON_EXTENSIONS) {
      if (extension === 'exe') continue
      expect(iconMediaType(`x.${extension}`), `missing media type for .${extension}`).toEqual(expect.any(String))
    }
    expect(iconMediaType('x.exe')).toBeUndefined()
  })
})
