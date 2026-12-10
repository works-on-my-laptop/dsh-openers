/**
 * macOS program icons (R03.9).
 *
 * A bundle names its own icon in `Contents/Info.plist`: `CFBundleIconFile`
 * first, `CFBundleIconName` when the first key is absent or empty. The value is
 * a plain file name under `Contents/Resources`; when it does not carry `.icns`
 * the suffix is added.
 *
 * The plist may be XML or binary, and a binary one is never parsed here: the
 * macOS `plutil` tool converts it to XML first, the same way the Windows
 * extractor shells out to PowerShell. Both the plist reader and the bundle
 * filesystem are injectable, so the whole lookup runs on a host without macOS.
 *
 * An icns file is the four bytes `icns`, a four-byte total length, then records
 * of a four-byte type, a four-byte length (including that header), and a
 * payload. Only a payload that really starts with the PNG signature counts:
 * the legacy resource-fork records (`is32`, `il32`, `it32`) and JPEG 2000
 * payloads are skipped even when their type is otherwise a valid one. Candidates
 * are tried in the fixed priority table below, so a bundle with many records
 * always yields the same one.
 *
 * Every failure — an unreadable plist, a malformed container, a missing icns, no
 * PNG record — answers null instead of throwing (R03.9). The icon chain then
 * falls back to the generic glyph.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { isApplicationBundle } from '../../shared/application-bundle'
import { isPngBytes } from '../png'
import { launchEnvironment } from './environment'
import type { IconSpawnFn, IconSpawnOptions, ProgramIcon } from './types'

/** The icns container signature. */
const ICNS_SIGNATURE = 'icns'

/** The container header: the signature and the total file length. */
const ICNS_HEADER_LENGTH = 8

/** One record header: a four-byte type and a four-byte length. */
const ICNS_RECORD_HEADER_LENGTH = 8

/** The suffix an icns icon file carries. */
export const ICNS_SUFFIX = '.icns'

/** The media type every PNG icns record is served with (R03.11). */
const ICNS_MEDIA_TYPE = 'image/png'

/**
 * The PNG-capable record types in priority order, highest resolution first.
 * Sizes are the pixel dimensions Apple documents for each type; the comment
 * gives the nominal point size and scale factor. At an equal pixel size the
 * Retina record comes first, because that is the asset current macOS ships —
 * the probe on a system bundle found a lone `ic13`. The order is written out
 * rather than computed so one bundle always resolves to the same record.
 */
export const ICNS_PNG_RECORD_PRIORITY = [
  'ic10', // 1024 px (512 pt @2x)
  'ic14', //  512 px (256 pt @2x)
  'ic09', //  512 px (512 pt @1x)
  'ic13', //  256 px (128 pt @2x)
  'ic08', //  256 px (256 pt @1x)
  'ic07', //  128 px (128 pt @1x)
  'ic12', //   64 px (32 pt @2x)
  'ic11', //   32 px (16 pt @2x)
] as const

/** The plist key that names the icon file, then the fallback key (R03.9). */
const ICON_NAME_KEYS = ['CFBundleIconFile', 'CFBundleIconName'] as const

/** The bundle-relative path of the plist that names the icon. */
const INFO_PLIST_PATH = 'Contents/Info.plist'

/** The bundle-relative directory that holds the icon file. */
const ICON_DIRECTORY_PATH = 'Contents/Resources'

/** The plist value node that follows a key: whitespace and comments first, then a tag. */
const VALUE_TAG_PATTERN = /^\s*(?:<!--[\s\S]*?-->\s*)*<([A-Za-z][A-Za-z0-9.-]*)\b[^>]*>/u

/** The XML entities a plist string can carry, named or numeric. */
const XML_ENTITY_PATTERN = /&(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/gu

/**
 * Read one icns container's records, grouped by record type in file order.
 * @param bytes - candidate icns bytes.
 * @returns the records, or null when the container header is not one this
 * parser trusts (wrong signature, short file, total length past the data).
 */
function readIcnsRecords(bytes: Uint8Array): ReadonlyMap<string, Uint8Array[]> | null {
  if (bytes.byteLength < ICNS_HEADER_LENGTH) return null
  if (String.fromCharCode(...bytes.subarray(0, 4)) !== ICNS_SIGNATURE) return null
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const declaredLength = view.getUint32(4)
  if (declaredLength < ICNS_HEADER_LENGTH || declaredLength > bytes.byteLength) return null

  const records = new Map<string, Uint8Array[]>()
  let offset = ICNS_HEADER_LENGTH
  while (offset + ICNS_RECORD_HEADER_LENGTH <= declaredLength) {
    const type = String.fromCharCode(...bytes.subarray(offset, offset + 4))
    const recordLength = view.getUint32(offset + 4)
    const end = offset + recordLength
    // A record that claims less than its header or reaches past the container
    // makes every following record unreachable; keep what was already read.
    if (recordLength < ICNS_RECORD_HEADER_LENGTH || end > declaredLength) break
    const payload = bytes.subarray(offset + ICNS_RECORD_HEADER_LENGTH, end)
    const sameType = records.get(type)
    if (sameType === undefined) records.set(type, [payload])
    else sameType.push(payload)
    offset = end
  }
  return records
}

/**
 * Pick the highest-priority PNG record out of one icns file (R03.9).
 * @param bytes - the whole icns file.
 * @returns the PNG record bytes, or null when no priority type carries a PNG.
 */
export function readIcnsPng(bytes: Uint8Array): Uint8Array | null {
  const records = readIcnsRecords(bytes)
  if (records === null) return null
  for (const type of ICNS_PNG_RECORD_PRIORITY) {
    for (const payload of records.get(type) ?? []) {
      if (isPngBytes(payload)) return payload
    }
  }
  return null
}

/**
 * Escape one literal for use inside a regular expression.
 * @param value - plain text such as a plist key.
 * @returns the text with regular-expression metacharacters escaped.
 */
function escapePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

/**
 * Decode the entities a plist string value may carry.
 * @param value - raw text between `<string>` and `</string>`.
 * @returns the decoded text; an unknown entity keeps its original spelling.
 */
function decodeXmlEntities(value: string): string {
  return value.replace(XML_ENTITY_PATTERN, (entity: string, name: string) => {
    if (name === 'amp') return '&'
    if (name === 'lt') return '<'
    if (name === 'gt') return '>'
    if (name === 'quot') return '"'
    if (name === 'apos') return "'"
    const code = name.startsWith('#x') ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10)
    return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity
  })
}

/**
 * Read one top-level dictionary string out of an XML property list. A key whose
 * value is not a `<string>` node has no string value.
 * @param xml - the plist document as XML.
 * @param key - dictionary key to look up.
 * @returns the string value, or null when the key or its `<string>` is absent.
 */
function readPlistString(xml: string, key: string): string | null {
  const keyMatch = new RegExp(`<key>\\s*${escapePattern(key)}\\s*</key>`, 'u').exec(xml)
  if (keyMatch === null) return null
  const afterKey = xml.slice(keyMatch.index + keyMatch[0].length)
  const tagMatch = VALUE_TAG_PATTERN.exec(afterKey)
  if (tagMatch === null || (tagMatch[1] ?? '').toLowerCase() !== 'string') return null
  const tag = tagMatch[0]
  const content = afterKey.slice(tagMatch.index + tag.length)
  if (tag.endsWith('/>')) return ''
  const close = content.indexOf('</string>')
  return close < 0 ? null : decodeXmlEntities(content.slice(0, close))
}

/**
 * The icon file name a bundle's Info.plist names (R03.9). `CFBundleIconFile` is
 * the historical key; `CFBundleIconName` is used when the first is absent or
 * empty.
 * @param xml - the plist document converted to XML.
 * @returns the name as written, or null when the plist names no icon.
 */
export function readBundleIconName(xml: string): string | null {
  for (const key of ICON_NAME_KEYS) {
    const value = readPlistString(xml, key)?.trim()
    if (value !== undefined && value !== '') return value
  }
  return null
}

/**
 * Locate the icns file a bundle's plist name points at (R03.9), adding the
 * suffix when the name does not carry it.
 * @param bundlePath - the `.app` directory.
 * @param iconName - icon file name read from the plist.
 * @returns the icns path, or null when the name is not a plain file name — a
 * separator would let a plist read outside the bundle's resources.
 */
export function resolveBundleIconPath(bundlePath: string, iconName: string): string | null {
  if (iconName === '' || iconName.includes('/') || iconName.includes('\\')) return null
  const fileName = iconName.endsWith(ICNS_SUFFIX) ? iconName : `${iconName}${ICNS_SUFFIX}`
  return posix.join(bundlePath, ICON_DIRECTORY_PATH, fileName)
}

/** The macOS property-list converter used to read any plist as XML (R03.9). */
export const PLUTIL_EXE = 'plutil'

/** The conversion `plutil` is always asked for; the output path follows it. */
export const PLUTIL_CONVERT_ARGS = ['-convert', 'xml1', '-o'] as const

/** The default plist spawn: the real Node implementation behind the seam. */
const realIconSpawn: IconSpawnFn = (command, args, options) => spawn(command, args, options)

/** What one plist conversion lets tests replace. */
export interface PlistDocumentOptions {
  /** Spawn seam; defaults to `node:child_process.spawn`. */
  readonly spawn?: IconSpawnFn
  /** Base environment; defaults to `process.env`. */
  readonly env?: NodeJS.ProcessEnv
  /** Temporary-directory factory; defaults to `mkdtempSync` under the OS temp directory. */
  readonly createTemporaryDirectory?: () => string
  /** Output reader; defaults to `node:fs.readFileSync` decoded as UTF-8. */
  readonly readFile?: (path: string) => string
  /** Temporary-directory remover; defaults to `node:fs.rmSync`. */
  readonly removeDirectory?: (path: string) => void
}

/**
 * Wait for one plist helper to exit.
 * @param spawnImpl - spawn seam.
 * @param command - helper executable.
 * @param args - argument array.
 * @param options - environment and child options.
 * @returns the exit code, or null when the process ended without one.
 */
function waitForExit(
  spawnImpl: IconSpawnFn,
  command: string,
  args: readonly string[],
  options: IconSpawnOptions,
): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const child = spawnImpl(command, args, options)
    child.once('exit', (code) => resolve(code))
    child.once('error', (error) => reject(error))
  })
}

/**
 * Read one property list as XML through the system `plutil` (R03.9). The tool
 * is asked to convert the source into a private temporary file, because a
 * binary plist must not be parsed by hand; the source path and the output path
 * are separate argv elements, never one command string. Every failure — no tool,
 * non-zero exit, unreadable output — answers null.
 * @param plistPath - absolute path of the plist to read.
 * @param options - spawn, environment, and temporary-path seams for tests.
 * @returns the plist document as XML text, or null when it cannot be read.
 */
export async function readPlistDocument(plistPath: string, options: PlistDocumentOptions = {}): Promise<string | null> {
  const spawnImpl = options.spawn ?? realIconSpawn
  const environment = options.env ?? process.env
  const createTemporaryDirectory =
    options.createTemporaryDirectory ?? (() => mkdtempSync(join(tmpdir(), 'dsh-openers-plist-')))
  const readFile = options.readFile ?? ((path: string) => readFileSync(path, 'utf8'))
  const removeDirectory = options.removeDirectory ?? ((path: string) => rmSync(path, { recursive: true, force: true }))

  let directory: string | undefined
  try {
    directory = createTemporaryDirectory()
    const output = join(directory, 'Info.plist')
    const exitCode = await waitForExit(spawnImpl, PLUTIL_EXE, [...PLUTIL_CONVERT_ARGS, output, plistPath], {
      env: launchEnvironment(environment),
      stdio: 'ignore',
      windowsHide: true,
    })
    return exitCode === 0 ? readFile(output) : null
  } catch {
    // No plutil, a spawn error, an unreadable output: no icon, never a route failure.
    return null
  } finally {
    if (directory !== undefined) {
      try {
        removeDirectory(directory)
      } catch {
        // Cleanup is best-effort; the read result is already decided.
      }
    }
  }
}

/** The filesystem surface the bundle icon lookup needs; injectable so tests need no macOS. */
export interface BundleIconFileSystem {
  /** Read one file's bytes; throws when the file cannot be read. */
  readFile(path: string): Uint8Array
}

/** The default bundle filesystem reader. */
export const nodeBundleIconFileSystem: BundleIconFileSystem = {
  readFile: (path) => readFileSync(path),
}

/**
 * Reads one bundle's Info.plist and answers the XML document. Injectable because
 * the default shells out to `plutil`, which only exists on macOS (R03.9).
 */
export type InfoPlistReader = (plistPath: string) => Promise<string | null>

/** What the bundle icon lookup depends on. */
export interface BundleIconOptions {
  /** Info.plist reader; defaults to `plutil -convert xml1`. */
  readonly readInfoPlist?: InfoPlistReader
  /** Bundle filesystem seam; defaults to `node:fs`. */
  readonly fileSystem?: BundleIconFileSystem
}

/**
 * Read one `.app` bundle's own icon (R03.9): the plist names the icns, and the
 * highest-priority PNG record in it is the icon. This only answers for a path
 * that carries the bundle suffix; the adapter decides whether the path is
 * really a bundle directory. Any failure answers null.
 * @param bundlePath - configured opener target.
 * @param options - plist reader and bundle filesystem seams for tests.
 * @returns the PNG record and its media type, or null when the bundle yields no icon.
 */
export async function readBundleIcon(bundlePath: string, options: BundleIconOptions = {}): Promise<ProgramIcon | null> {
  if (!isApplicationBundle(bundlePath)) return null
  const readInfoPlist = options.readInfoPlist ?? readPlistDocument
  const fileSystem = options.fileSystem ?? nodeBundleIconFileSystem
  try {
    const xml = await readInfoPlist(posix.join(bundlePath, INFO_PLIST_PATH))
    if (xml === null) return null
    const iconName = readBundleIconName(xml)
    if (iconName === null) return null
    const iconPath = resolveBundleIconPath(bundlePath, iconName)
    if (iconPath === null) return null
    const png = readIcnsPng(fileSystem.readFile(iconPath))
    return png === null ? null : { bytes: png, mediaType: ICNS_MEDIA_TYPE }
  } catch {
    // A missing plist, a missing icns, or a malformed container: no icon.
    return null
  }
}
