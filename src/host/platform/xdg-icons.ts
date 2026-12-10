/**
 * Desktop-entry icon lookup for Linux (R03.10).
 *
 * A `.desktop` opener is the only Linux target that carries an icon: its
 * `Icon=` value is either an absolute path used as-is, or a bare name searched
 * in the XDG data directories and then `/usr/share/pixmaps`. Only `<name>.png`
 * and `<name>.svg` are considered, because those are the two media types the
 * icon route serves; `xpm` is out of scope. When several files match, the one
 * with the largest pixel area wins.
 *
 * The search is a fixed-directory approximation of the freedesktop theme
 * layout: each data directory's `icons` tree contributes every theme's `apps`
 * directory and every per-size directory below it. Theme inheritance
 * (`index.theme`) and theme preference order are deliberately not implemented;
 * the fixed search already covers what distributions ship.
 *
 * Both the environment and the filesystem are injectable so the lookup can be
 * tested on a host whose own paths are irrelevant.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { posix } from 'node:path'
import type { ProgramIcon } from './types'

/** The XDG data directories searched when `XDG_DATA_DIRS` is unset or empty. */
export const DEFAULT_XDG_DATA_DIRECTORIES = ['/usr/local/share', '/usr/share'] as const

/** The legacy flat icon directory searched after every XDG data directory. */
export const XDG_PIXMAPS_DIRECTORY = '/usr/share/pixmaps'

/** The only icon suffixes this lookup reads, in the order they are tried. */
const ICON_EXTENSIONS = ['png', 'svg'] as const

/** One accepted icon suffix. */
type IconExtension = (typeof ICON_EXTENSIONS)[number]

/** The media type each accepted suffix is served with (R03.11). */
const ICON_MEDIA_TYPES: Readonly<Record<IconExtension, string>> = {
  png: 'image/png',
  svg: 'image/svg+xml',
}

/** The one group the `Icon=` key lives in; action groups carry their own keys. */
const DESKTOP_ENTRY_GROUP = 'Desktop Entry'

/** The key that names the entry's icon. */
const ICON_KEY = 'Icon'

/** The general string escapes of the desktop entry format, applied before use. */
const VALUE_ESCAPES: Readonly<Record<string, string>> = {
  s: ' ',
  n: '\n',
  t: '\t',
  r: '\r',
  '\\': '\\',
}

/** The eight-byte PNG file signature. */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const

/** The PNG chunk type that carries the dimensions. */
const PNG_HEADER_TYPE = 'IHDR'

/** The filesystem surface the lookup needs; injectable so tests need no real files. */
export interface DesktopIconFileSystem {
  /** Read one file's bytes; throws when the file cannot be read. */
  readFile(path: string): Uint8Array
  /** List one directory's entry names; throws when the directory cannot be read. */
  readDirectory(path: string): readonly string[]
}

/** The default filesystem reader. */
export const nodeDesktopIconFileSystem: DesktopIconFileSystem = {
  readFile: (path) => readFileSync(path),
  readDirectory: (path) => readdirSync(path),
}

/** What the icon lookup depends on. */
export interface DesktopIconOptions {
  /** Base environment holding the XDG variables; defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv
  /** Filesystem seam; defaults to `node:fs`. */
  readonly fileSystem?: DesktopIconFileSystem
}

/** One matched icon file with the area used to rank it. */
interface IconCandidate {
  readonly bytes: Uint8Array
  readonly mediaType: string
  readonly area: number
}

/**
 * Apply the format's general string escapes to one value.
 * @param value - raw value after `=`, already trimmed.
 * @returns the unescaped value; an unknown escape keeps its backslash.
 */
function unescapeValue(value: string): string {
  return value.replace(/\\(.)/gu, (match, escaped: string) => VALUE_ESCAPES[escaped] ?? match)
}

/**
 * Read `Icon=` from the `[Desktop Entry]` group only, the first occurrence
 * winning. An entry with no usable key, or an empty value, has no icon.
 * @param content - whole `.desktop` file contents.
 * @returns the unescaped icon path or name, or null when there is none.
 */
export function readDesktopIconName(content: string): string | null {
  let group = ''
  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    if (line.startsWith('[')) {
      const close = line.indexOf(']')
      group = close > 0 ? line.slice(1, close).trim() : ''
      continue
    }
    if (group !== DESKTOP_ENTRY_GROUP) continue
    const separator = line.indexOf('=')
    if (separator <= 0) continue
    if (line.slice(0, separator).trim() !== ICON_KEY) continue
    const value = unescapeValue(line.slice(separator + 1).trim())
    return value === '' ? null : value
  }
  return null
}

/**
 * The media type an icon file is served with, decided by its suffix.
 * @param path - icon file path.
 * @returns the media type, or null for a suffix this lookup does not accept.
 */
function mediaTypeForIconPath(path: string): string | null {
  const extension = posix.extname(path).slice(1).toLowerCase()
  return extension === 'png' || extension === 'svg' ? ICON_MEDIA_TYPES[extension] : null
}

/**
 * Read the pixel area of a PNG from its IHDR chunk.
 * @param bytes - candidate PNG bytes.
 * @returns width times height, or 0 when the bytes are not a PNG with an IHDR.
 */
function pngArea(bytes: Uint8Array): number {
  if (bytes.byteLength < 24) return 0
  if (!PNG_SIGNATURE.every((value, index) => bytes[index] === value)) return 0
  if (String.fromCharCode(...bytes.subarray(12, 16)) !== PNG_HEADER_TYPE) return 0
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  return view.getUint32(16) * view.getUint32(20)
}

/**
 * Collect the attributes of one SVG opening tag. Attribute names are folded to
 * lower case so `viewBox` can be looked up without a case dance.
 * @param tag - the opening `<svg ...>` tag.
 * @returns attribute values by lower-cased name.
 */
function svgAttributes(tag: string): Readonly<Record<string, string>> {
  const attributes: Record<string, string> = {}
  const pattern = /([A-Za-z_:][A-Za-z0-9_:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/gu
  for (const match of tag.matchAll(pattern)) {
    const name = match[1]?.toLowerCase()
    if (name === undefined) continue
    attributes[name] = match[2] ?? match[3] ?? ''
  }
  return attributes
}

/**
 * Read one plain pixel length, accepting a bare number or a `px` suffix.
 * @param value - attribute value such as `48` or `48px`.
 * @returns the number, or 0 for percentages, other units, or no value.
 */
function pixelCount(value: string | undefined): number {
  if (value === undefined) return 0
  const match = /^\s*(\d+(?:\.\d+)?)\s*(?:px)?\s*$/u.exec(value)
  return match === null ? 0 : Number(match[1])
}

/**
 * Read the pixel area an SVG declares. `viewBox` wins; otherwise `width` and
 * `height` are used, with a missing height assuming a square icon.
 * @param bytes - candidate SVG bytes.
 * @returns the declared area, or 0 when the file gives no usable dimension.
 */
function svgArea(bytes: Uint8Array): number {
  const root = /<svg\b[^>]*>/iu.exec(Buffer.from(bytes).toString('utf8'))
  if (root === null) return 0
  const attributes = svgAttributes(root[0])
  const viewBox = attributes.viewbox
  if (viewBox !== undefined) {
    const numbers = viewBox
      .trim()
      .split(/[\s,]+/u)
      .map(Number)
    if (numbers.length === 4 && numbers.every(Number.isFinite)) {
      const area = Math.abs((numbers[2] ?? 0) * (numbers[3] ?? 0))
      if (area > 0) return area
    }
  }
  const width = pixelCount(attributes.width)
  const height = pixelCount(attributes.height) || width
  return width > 0 ? width * height : 0
}

/**
 * Read one candidate icon file and measure it.
 * @param fileSystem - filesystem seam.
 * @param path - exact file path to read.
 * @param mediaType - media type matching the path's suffix.
 * @returns the candidate, or null when the file is unreadable or empty.
 */
function readCandidate(fileSystem: DesktopIconFileSystem, path: string, mediaType: string): IconCandidate | null {
  let bytes: Uint8Array
  try {
    bytes = fileSystem.readFile(path)
  } catch {
    // Missing, unreadable, or a directory: simply not a match.
    return null
  }
  if (bytes.byteLength === 0) return null
  return { bytes, mediaType, area: mediaType === 'image/png' ? pngArea(bytes) : svgArea(bytes) }
}

/**
 * Keep whichever candidate covers more pixels; on a tie the earlier search hit
 * wins, so the documented directory order decides.
 * @param current - best candidate so far, or null.
 * @param candidate - next candidate, possibly null.
 * @returns the better of the two.
 */
function larger(current: IconCandidate | null, candidate: IconCandidate | null): IconCandidate | null {
  if (candidate === null) return current
  if (current === null || candidate.area > current.area) return candidate
  return current
}

/**
 * The XDG data directories to search, in order.
 * @param env - environment holding `XDG_DATA_HOME` and `XDG_DATA_DIRS`.
 * @returns the absolute base directories; a relative or empty value is ignored
 * per the XDG base directory specification.
 */
function xdgDataDirectories(env: NodeJS.ProcessEnv): string[] {
  const directories: string[] = []
  const home = env.XDG_DATA_HOME?.trim()
  if (home !== undefined && home !== '' && posix.isAbsolute(home)) directories.push(home)
  const configured = env.XDG_DATA_DIRS?.trim()
  if (configured === undefined || configured === '') {
    directories.push(...DEFAULT_XDG_DATA_DIRECTORIES)
  } else {
    for (const directory of configured.split(':')) {
      const trimmed = directory.trim()
      if (trimmed !== '' && posix.isAbsolute(trimmed)) directories.push(trimmed)
    }
  }
  return directories
}

/**
 * List the `apps` directories below one `icons` root: every theme's own `apps`
 * directory plus each per-size directory inside that theme.
 * @param fileSystem - filesystem seam.
 * @param iconsRoot - one data directory's `icons` directory.
 * @returns candidate directories, in a stable order; empty when none exist.
 */
function applicationIconDirectories(fileSystem: DesktopIconFileSystem, iconsRoot: string): string[] {
  let themes: readonly string[]
  try {
    themes = fileSystem.readDirectory(iconsRoot)
  } catch {
    // A data directory without icons contributes nothing.
    return []
  }
  const directories: string[] = []
  for (const theme of [...themes].sort()) {
    const themeDirectory = posix.join(iconsRoot, theme)
    directories.push(posix.join(themeDirectory, 'apps'))
    let sizes: readonly string[]
    try {
      sizes = fileSystem.readDirectory(themeDirectory)
    } catch {
      // A theme directory that cannot be listed still got its own `apps` above.
      continue
    }
    for (const size of [...sizes].sort()) {
      directories.push(posix.join(themeDirectory, size, 'apps'))
    }
  }
  return directories
}

/**
 * Resolve a bare icon name to the largest matching png or svg.
 * @param fileSystem - filesystem seam.
 * @param env - environment holding the XDG variables.
 * @param name - `Icon=` value that is not an absolute path.
 * @returns the winning icon, or null when no accepted file exists.
 */
function findNamedIcon(fileSystem: DesktopIconFileSystem, env: NodeJS.ProcessEnv, name: string): IconCandidate | null {
  // An icon name never contains a separator; refusing one keeps the search from
  // walking out of the fixed directories.
  if (name.includes('/') || name.includes('\\')) return null
  let best: IconCandidate | null = null
  for (const base of xdgDataDirectories(env)) {
    for (const directory of applicationIconDirectories(fileSystem, posix.join(base, 'icons'))) {
      for (const extension of ICON_EXTENSIONS) {
        best = larger(
          best,
          readCandidate(fileSystem, posix.join(directory, `${name}.${extension}`), ICON_MEDIA_TYPES[extension]),
        )
      }
    }
  }
  for (const extension of ICON_EXTENSIONS) {
    best = larger(
      best,
      readCandidate(fileSystem, posix.join(XDG_PIXMAPS_DIRECTORY, `${name}.${extension}`), ICON_MEDIA_TYPES[extension]),
    )
  }
  return best
}

/**
 * Read one desktop entry's icon (R03.10). An absolute `Icon=` path is used
 * as-is; a bare name is searched in the XDG data directories and
 * `/usr/share/pixmaps`. Any unreadable entry, unaccepted suffix, or missing
 * file answers null — the icon chain then falls back to the generic glyph.
 * @param entryPath - `.desktop` file path, normally absolute.
 * @param options - environment and filesystem seams.
 * @returns the icon bytes and media type, or null when there is no usable icon.
 */
export function readDesktopIcon(entryPath: string, options: DesktopIconOptions = {}): ProgramIcon | null {
  const fileSystem = options.fileSystem ?? nodeDesktopIconFileSystem
  const env = options.env ?? process.env
  let content: string
  try {
    content = Buffer.from(fileSystem.readFile(entryPath)).toString('utf8')
  } catch {
    // Missing or unreadable entry: no icon, not an error.
    return null
  }
  const icon = readDesktopIconName(content)
  if (icon === null) return null
  if (posix.isAbsolute(icon)) {
    const mediaType = mediaTypeForIconPath(icon)
    if (mediaType === null) return null
    const candidate = readCandidate(fileSystem, icon, mediaType)
    return candidate === null ? null : { bytes: candidate.bytes, mediaType: candidate.mediaType }
  }
  const candidate = findNamedIcon(fileSystem, env, icon)
  return candidate === null ? null : { bytes: candidate.bytes, mediaType: candidate.mediaType }
}
