/**
 * The opener icon chain (R01.12, R02.11): custom icon → exe icon → none. The
 * custom icon is either served as-is (png, jpg, jpeg, webp, svg, ico) or, for a
 * configured `.exe`, its embedded icon is extracted. The Host owns every
 * decision here — which configured file is readable and safe to serve, whether
 * an extracted icon already exists for this executable version, and what media
 * type the bytes are served with. The Client only consumes URLs and keeps its
 * inline generic glyph as the final fallback.
 *
 * Custom images and `.ico` files are read on demand, so replacing the file
 * shows up on the next request. Exe icons — for the opener or for a configured
 * `.exe` icon — are extracted once per executable version and cached under
 * `$DSH_HOME/cache/dsh-openers/icons/`; a cache hit never invokes the extractor.
 * Every failure in this module (unreadable file, unsupported extension,
 * extraction crash, cache I/O) degrades to "no icon", never to a route failure.
 */
import { readFileSync, statSync } from 'node:fs'
import { extname } from 'node:path'
import type { Opener } from '../shared/config'
import type { ExeFileStat, IconCache } from './icon-cache'
import { isPngBytes } from './png'

/** The media type each icon extension served as-is uses (R01.10, R02.11). */
const ICON_MEDIA_TYPES: Readonly<Record<string, string>> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
}

/** A configured `.exe` is not served directly; its embedded icon is extracted. */
const EXE_ICON_EXTENSION = 'exe'

/** How an extracted exe icon is served; `System.Drawing` always saves PNG. */
const EXE_ICON_MEDIA_TYPE = 'image/png'

/** Reads custom icon bytes; injectable so a test can make a configured file unreadable. */
export interface IconFileSystem {
  /** Read one file's bytes; throws when the file cannot be read. */
  readFile(path: string): Uint8Array
}

/** One icon ready to serve. */
export interface IconImage {
  /** Raw image bytes. */
  readonly bytes: Uint8Array
  /** Media type matching the icon source. */
  readonly mediaType: string
}

/** Why the icon route answers 404 (R01.12). */
export const ICON_FAILURE_REASONS = ['icon-not-configured', 'icon-unsupported', 'icon-unreadable'] as const

/** One reason the icon chain yielded no bytes. */
export type IconFailureReason = (typeof ICON_FAILURE_REASONS)[number]

/** The outcome of resolving one opener's icon. */
export type IconResolution =
  | { readonly ok: true; readonly image: IconImage }
  | { readonly ok: false; readonly reason: IconFailureReason }

/** The default custom-image reader. */
export const nodeIconFileSystem: IconFileSystem = {
  readFile: (path) => readFileSync(path),
}

/**
 * Read the lower-cased extension of one icon path.
 * @param path - configured icon path.
 * @returns the extension without its dot, or an empty string when there is none.
 */
function iconExtension(path: string): string {
  return extname(path).slice(1).toLowerCase()
}

/**
 * Map an icon path to the media type it is served with when served as-is.
 * @param path - configured icon path.
 * @returns the media type, or undefined for an extension this plugin does not
 * serve directly (`.exe` is extracted instead).
 */
export function iconMediaType(path: string): string | undefined {
  return ICON_MEDIA_TYPES[iconExtension(path)]
}

/**
 * Read an executable's cache identity.
 * @param path - absolute executable path.
 * @returns its modification time and size, or null when it is not a readable file.
 */
export function statExeFile(path: string): ExeFileStat | null {
  try {
    const stat = statSync(path)
    return stat.isFile() ? { mtimeMs: stat.mtimeMs, size: stat.size } : null
  } catch {
    // Missing, unreadable, or a directory: no exe icon either way.
    return null
  }
}

/** What the resolver depends on; every source is replaceable in tests. */
export interface IconResolverOptions {
  /** Custom-image reader; defaults to `node:fs`. */
  readonly fileSystem?: IconFileSystem
  /** The exe icon cache, normally under `$DSH_HOME/cache/dsh-openers/icons`. */
  readonly iconCache: IconCache
  /** Platform extractor; a rejection is treated as "no exe icon" (R01.20). */
  readonly extractExeIcon: (exe: string) => Promise<Uint8Array | null>
  /** Executable file information; defaults to `statSync`. */
  readonly readExeStat?: (exe: string) => ExeFileStat | null
}

/** Resolve one opener's icon through the fixed chain. */
export type IconResolver = (opener: Pick<Opener, 'icon' | 'exe'>) => Promise<IconResolution>

/**
 * Resolve the configured custom icon, whether it is served as-is or extracted
 * from a configured executable.
 * @param opener - the stored opener; only its `icon` path is read.
 * @param fileSystem - byte reader.
 * @param resolveExeIcon - cached extractor for `.exe` icon paths.
 * @returns the image bytes and media type, or why there is nothing to serve.
 */
async function resolveCustomIcon(
  opener: Pick<Opener, 'icon'>,
  fileSystem: IconFileSystem,
  resolveExeIcon: (exe: string) => Promise<Uint8Array | null>,
): Promise<IconResolution> {
  if (opener.icon === null) return { ok: false, reason: 'icon-not-configured' }
  if (iconExtension(opener.icon) === EXE_ICON_EXTENSION) {
    const bytes = await resolveExeIcon(opener.icon)
    if (bytes !== null) return { ok: true, image: { bytes, mediaType: EXE_ICON_MEDIA_TYPE } }
    return { ok: false, reason: 'icon-unreadable' }
  }
  const mediaType = iconMediaType(opener.icon)
  if (mediaType === undefined) return { ok: false, reason: 'icon-unsupported' }
  try {
    return { ok: true, image: { bytes: fileSystem.readFile(opener.icon), mediaType } }
  } catch {
    return { ok: false, reason: 'icon-unreadable' }
  }
}

/**
 * Build the icon resolver for one mount.
 * @param options - cache, extractor, and reader seams.
 * @returns a resolver that answers custom icon, then exe icon, then no icon.
 */
export function createIconResolver(options: IconResolverOptions): IconResolver {
  const fileSystem = options.fileSystem ?? nodeIconFileSystem
  const readExeStat = options.readExeStat ?? statExeFile

  /**
   * Resolve the exe icon for one executable version, extracting only on a cache miss.
   * @param exe - absolute executable path.
   * @returns PNG bytes, or null when this executable yields no icon.
   */
  async function resolveExeIcon(exe: string): Promise<Uint8Array | null> {
    const stat = readExeStat(exe)
    if (stat === null) return null
    const cached = options.iconCache.read(exe, stat)
    if (cached !== null) return cached
    let bytes: Uint8Array | null
    try {
      bytes = await options.extractExeIcon(exe)
    } catch {
      // An unsupported or broken extractor is simply "no exe icon" (R01.20).
      return null
    }
    if (bytes === null || !isPngBytes(bytes)) return null
    try {
      options.iconCache.write(exe, stat, bytes)
    } catch {
      // Caching is an optimization; the extracted bytes are still served.
    }
    return bytes
  }

  return async (opener) => {
    const custom = await resolveCustomIcon(opener, fileSystem, resolveExeIcon)
    if (custom.ok) return custom
    const bytes = await resolveExeIcon(opener.exe)
    if (bytes !== null) return { ok: true, image: { bytes, mediaType: EXE_ICON_MEDIA_TYPE } }
    // When neither source yields bytes, the custom-icon failure is the useful
    // reason; with no configured icon it is `icon-not-configured`.
    return custom
  }
}
