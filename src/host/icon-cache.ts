/**
 * The program icon cache (R01.12, R03.11, ADR-0005). Extracted icons live under
 * `$DSH_HOME/cache/dsh-openers/icons/`, and one entry is keyed by the launchable
 * path plus the file's modification time and size, so replacing an executable
 * makes its old entry unreachable without any explicit invalidation.
 *
 * Each entry records the media type the extractor answered alongside the bytes:
 * a versioned magic line, the media type, a newline, then the exact image bytes.
 * A legacy entry that holds bare PNG bytes (written before media types were
 * recorded) is still served as `image/png`; an unmarked entry that is not PNG is
 * a miss, so XML or other bytes can never be sent as PNG. One executable
 * version keeps at most one entry, so a later extraction that answers a
 * different media type replaces the earlier answer rather than cross-hitting it.
 *
 * The cache is a best-effort accelerator: reads answer `null` for anything
 * missing, unreadable, or corrupt, and writes are atomic (temporary file plus
 * rename) and never throw, so a broken cache can cost an extraction but can
 * never fail a route.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { ProgramIcon } from './platform/types'
import { isPngBytes } from './png'

/** The filesystem facts that identify one version of an executable. */
export interface ExeFileStat {
  /** Last modification time in milliseconds. */
  readonly mtimeMs: number
  /** File size in bytes. */
  readonly size: number
}

/** The cache face the icon chain reads and writes through. */
export interface IconCache {
  /**
   * Read one cached icon's raw bytes.
   * @param exe - absolute launchable path.
   * @param stat - the target's current modification time and size.
   * @returns the cached image bytes, or null when there is no usable entry.
   */
  read(exe: string, stat: ExeFileStat): Uint8Array | null
  /**
   * Read one cached icon together with the media type it was stored under
   * (R03.11). Prefer this over `read`; serving bytes needs their media type.
   * @param exe - absolute launchable path.
   * @param stat - the target's current modification time and size.
   * @returns the cached image, or null when there is no usable entry.
   */
  readImage(exe: string, stat: ExeFileStat): ProgramIcon | null
  /**
   * Store one extracted icon; failures are swallowed because caching is optional.
   * @param exe - absolute launchable path.
   * @param stat - the target's modification time and size at extraction.
   * @param bytes - image bytes produced by the extractor.
   * @param mediaType - media type the extractor answered for those bytes;
   * defaults to PNG for callers that only have PNG bytes.
   */
  write(exe: string, stat: ExeFileStat, bytes: Uint8Array, mediaType?: string): void
}

/**
 * The byte-level filesystem seam. Injecting it keeps the atomic-write and
 * unreadable-entry paths testable without touching real permissions.
 */
export interface IconCacheFileSystem {
  /** Read one cache file; throws when it cannot be read. */
  readFile(path: string): Uint8Array
  /** Write one complete file. */
  writeFile(path: string, bytes: Uint8Array): void
  /** Rename one file over another. */
  rename(from: string, to: string): void
  /** Create a directory and its parents. */
  mkdir(directory: string): void
  /** Remove a file, best-effort. */
  unlink(path: string): void
}

/** What the cache depends on; both parts are replaceable in tests. */
export interface IconCacheOptions {
  /** Directory that owns every entry, normally `$DSH_HOME/cache/dsh-openers/icons`. */
  readonly directory: string
  /** Filesystem seam; defaults to `node:fs`. */
  readonly fileSystem?: Partial<IconCacheFileSystem>
}

/** The default `node:fs` seam. */
const nodeIconCacheFileSystem: IconCacheFileSystem = {
  readFile: (path) => readFileSync(path),
  writeFile: (path, bytes) => writeFileSync(path, bytes),
  rename: (from, to) => renameSync(from, to),
  mkdir: (directory) => mkdirSync(directory, { recursive: true }),
  unlink: (path) => {
    try {
      unlinkSync(path)
    } catch {
      // A missing temporary file is already the desired state.
    }
  },
}

/** Marks an entry that records the media type of its bytes. */
const ENTRY_MAGIC = Buffer.from('dsh-openers-icon/1\n', 'utf8')

/** The media type travels in a response header, so only simple image types are stored. */
const MEDIA_TYPE_PATTERN = /^image\/[a-z0-9.+-]+$/u

/** The line break between the media type and the image bytes. */
const NEWLINE = 0x0a

/** Counter making one write's temporary file unique inside this process. */
let temporarySequence = 0

/**
 * The file name one executable version is cached under: a SHA-256 over the exe
 * path, its modification time, and its size. The `.png` suffix is historical —
 * an entry records its actual media type inside the file.
 * @param exe - absolute executable path.
 * @param stat - the executable's modification time and size.
 * @returns the stable cache file name.
 */
export function iconCacheFileName(exe: string, stat: ExeFileStat): string {
  const key = createHash('sha256').update(`${exe}\u0000${stat.mtimeMs}\u0000${stat.size}`).digest('hex')
  return `${key}.png`
}

/**
 * Whether one byte sequence starts with another.
 * @param bytes - candidate entry bytes.
 * @param prefix - expected prefix.
 * @returns true when `prefix` is a prefix of `bytes`.
 */
function startsWith(bytes: Uint8Array, prefix: Uint8Array): boolean {
  if (bytes.byteLength < prefix.byteLength) return false
  return prefix.every((byte, index) => bytes[index] === byte)
}

/**
 * Build one cache entry: magic, media type, newline, image bytes.
 * @param bytes - image bytes from the extractor.
 * @param mediaType - media type the extractor answered.
 * @returns the bytes to store on disk.
 */
function encodeEntry(bytes: Uint8Array, mediaType: string): Uint8Array {
  return Buffer.concat([ENTRY_MAGIC, Buffer.from(mediaType, 'utf8'), Buffer.from([NEWLINE]), bytes])
}

/**
 * Decode one cache entry, rejecting anything whose media type and bytes
 * disagree.
 * @param bytes - raw cache file contents.
 * @returns the stored image, or null for a missing, corrupt, or legacy non-PNG entry.
 */
function decodeEntry(bytes: Uint8Array): ProgramIcon | null {
  if (!startsWith(bytes, ENTRY_MAGIC)) {
    // Entries written before media types were recorded hold bare PNG bytes by
    // construction; serving one as PNG is accurate. Anything else is not an
    // icon this cache can describe, so it is a miss.
    return isPngBytes(bytes) ? { bytes: new Uint8Array(bytes), mediaType: 'image/png' } : null
  }
  const end = bytes.indexOf(NEWLINE, ENTRY_MAGIC.byteLength)
  if (end < 0) return null
  const mediaType = Buffer.from(bytes.subarray(ENTRY_MAGIC.byteLength, end)).toString('utf8')
  if (!MEDIA_TYPE_PATTERN.test(mediaType)) return null
  const payload = new Uint8Array(bytes.subarray(end + 1))
  // A PNG-labelled entry that is not a PNG is corrupt; never forward it as PNG.
  if (mediaType === 'image/png' && !isPngBytes(payload)) return null
  return { bytes: payload, mediaType }
}

/**
 * Build the program icon cache.
 * @param options - cache directory and optional filesystem seam.
 * @returns the cache implementation.
 */
export function createIconCache(options: IconCacheOptions): IconCache {
  const fileSystem: IconCacheFileSystem = { ...nodeIconCacheFileSystem, ...options.fileSystem }

  /**
   * Resolve one version's absolute cache path.
   * @param exe - absolute executable path.
   * @param stat - the executable's modification time and size.
   * @returns the path of its cache entry.
   */
  const cachePath = (exe: string, stat: ExeFileStat): string => join(options.directory, iconCacheFileName(exe, stat))

  /**
   * Read and decode one version's entry.
   * @param exe - absolute launchable path.
   * @param stat - the target's modification time and size.
   * @returns the stored image, or null when there is no usable entry.
   */
  const readImage = (exe: string, stat: ExeFileStat): ProgramIcon | null => {
    try {
      return decodeEntry(fileSystem.readFile(cachePath(exe, stat)))
    } catch {
      return null
    }
  }

  return {
    read: (exe, stat) => readImage(exe, stat)?.bytes ?? null,
    readImage,
    write(exe, stat, bytes, mediaType = 'image/png') {
      if (!MEDIA_TYPE_PATTERN.test(mediaType)) return
      const entry = encodeEntry(bytes, mediaType)
      const final = cachePath(exe, stat)
      temporarySequence += 1
      const temporary = join(options.directory, `.${basename(final)}.${process.pid}.${temporarySequence}.tmp`)
      try {
        fileSystem.mkdir(options.directory)
        fileSystem.writeFile(temporary, entry)
        fileSystem.rename(temporary, final)
      } catch {
        try {
          fileSystem.unlink(temporary)
        } catch {
          // Cleanup is best-effort; caching never fails the caller.
        }
      }
    },
  }
}
