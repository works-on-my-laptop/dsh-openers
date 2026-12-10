/**
 * The opener icon chain (R01.12, R02.11, R03.11): custom icon → program icon →
 * none. The custom icon is either served as-is (png, jpg, jpeg, webp, svg, ico)
 * or, for a configured `.exe`, its embedded icon is extracted. The Host owns
 * every decision here — which configured file is readable and safe to serve,
 * whether an extracted icon already exists for this executable version, and
 * what media type the bytes are served with. The media type always comes from
 * the platform extractor; nothing here assumes PNG. The Client only consumes
 * URLs and keeps its inline generic glyph as the final fallback.
 *
 * Custom images and `.ico` files are read on demand, so replacing the file
 * shows up on the next request. Program icons — for the opener or for a
 * configured `.exe` icon — are extracted once per executable version and cached
 * under `$DSH_HOME/cache/dsh-openers/icons/`; a cache hit never invokes the
 * extractor. Every failure in this module (unreadable file, unsupported
 * extension, extraction crash, cache I/O) degrades to "no icon", never to a
 * route failure.
 */
import { readFileSync, statSync } from 'node:fs'
import { extname } from 'node:path'
import type { Opener } from '../shared/config'
import type { IconCache, ProgramStat } from './icon-cache'
import type { ProgramIcon } from './platform/types'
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

/** The media type shape the icon route can send; a broken extractor answer is no icon. */
const MEDIA_TYPE_PATTERN = /^image\/[a-z0-9.+-]+$/u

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
 * Whether one configured icon path names a `.exe` whose embedded icon is
 * extracted instead of served directly (R01.12, R03.12).
 * @param path - configured icon path, or null when none is configured.
 * @returns whether the icon source is an executable.
 */
export function isExeIconPath(path: string | null): boolean {
  return path !== null && iconExtension(path) === EXE_ICON_EXTENSION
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
 * Read a launchable target's cache identity (R01.12, R03.9).
 *
 * A directory counts: on macOS the launchable target is the `.app` bundle itself,
 * and refusing directories here would keep every bundle away from the icon
 * extractor. A bundle's identity is its own modification time and entry size,
 * which changes when the application is replaced; an icon swapped *inside* an
 * existing bundle can therefore serve the cached one until the bundle changes.
 * That is the same best-effort trade the cache already makes for files.
 * @param path - absolute launchable path.
 * @returns its modification time and size, or null when nothing readable is there.
 */
export function statProgramTarget(path: string): ProgramStat | null {
  try {
    const stat = statSync(path)
    if (!stat.isFile() && !stat.isDirectory()) return null
    return { mtimeMs: stat.mtimeMs, size: stat.size }
  } catch {
    // Missing, unreadable, or a special file: no program icon either way.
    return null
  }
}

/**
 * Whether one extractor answer can be served as an icon: the media type must be
 * a plain image type, and PNG-labelled bytes must actually be PNG (R03.11).
 * @param icon - extractor answer.
 * @returns whether the bytes and their media type agree.
 */
function isServableIcon(icon: ProgramIcon): boolean {
  if (!MEDIA_TYPE_PATTERN.test(icon.mediaType)) return false
  return icon.mediaType !== 'image/png' || isPngBytes(icon.bytes)
}

/** What the resolver depends on; every source is replaceable in tests. */
export interface IconResolverOptions {
  /** Custom-image reader; defaults to `node:fs`. */
  readonly fileSystem?: IconFileSystem
  /** The program icon cache, normally under `$DSH_HOME/cache/dsh-openers/icons`. */
  readonly iconCache: IconCache
  /** Platform extractor; a rejection is treated as "no program icon" (R01.20). */
  readonly extractProgramIcon: (launchable: string) => Promise<ProgramIcon | null>
  /** Launchable-target information; defaults to `statSync`. */
  readonly readProgramStat?: (target: string) => ProgramStat | null
}

/** Resolve one opener's icon through the fixed chain. */
export type IconResolver = (opener: Pick<Opener, 'icon' | 'exe'>) => Promise<IconResolution>

/**
 * Resolve the configured custom icon, whether it is served as-is or extracted
 * from a configured executable.
 * @param opener - the stored opener; only its `icon` path is read.
 * @param fileSystem - byte reader.
 * @param resolveProgramIcon - cached extractor for `.exe` icon paths.
 * @returns the image bytes and media type, or why there is nothing to serve.
 */
async function resolveCustomIcon(
  opener: Pick<Opener, 'icon'>,
  fileSystem: IconFileSystem,
  resolveProgramIcon: (launchable: string) => Promise<ProgramIcon | null>,
): Promise<IconResolution> {
  if (opener.icon === null) return { ok: false, reason: 'icon-not-configured' }
  if (isExeIconPath(opener.icon)) {
    const icon = await resolveProgramIcon(opener.icon)
    if (icon !== null) return { ok: true, image: icon }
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
 * @returns a resolver that answers custom icon, then program icon, then no icon.
 */
export function createIconResolver(options: IconResolverOptions): IconResolver {
  const fileSystem = options.fileSystem ?? nodeIconFileSystem
  const readProgramStat = options.readProgramStat ?? statProgramTarget

  /**
   * Resolve the program icon for one executable version, extracting only on a
   * cache miss.
   * @param launchable - absolute launchable path.
   * @returns the image bytes and their media type, or null when this target
   * yields no icon.
   */
  async function resolveProgramIcon(launchable: string): Promise<ProgramIcon | null> {
    const stat = readProgramStat(launchable)
    if (stat === null) return null
    const cached = options.iconCache.readImage(launchable, stat)
    if (cached !== null) return cached
    let extracted: ProgramIcon | null
    try {
      extracted = await options.extractProgramIcon(launchable)
    } catch {
      // An unsupported or broken extractor is simply "no program icon" (R01.20).
      return null
    }
    if (extracted === null || !isServableIcon(extracted)) return null
    try {
      options.iconCache.write(launchable, stat, extracted.bytes, extracted.mediaType)
    } catch {
      // Caching is an optimization; the extracted bytes are still served.
    }
    return extracted
  }

  return async (opener) => {
    const custom = await resolveCustomIcon(opener, fileSystem, resolveProgramIcon)
    if (custom.ok) return custom
    const icon = await resolveProgramIcon(opener.exe)
    if (icon !== null) return { ok: true, image: icon }
    // When neither source yields bytes, the custom-icon failure is the useful
    // reason; with no configured icon it is `icon-not-configured`.
    return custom
  }
}
