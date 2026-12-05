/**
 * The exe icon cache (R01.12, ADR-0005). Extracted icons live under
 * `$DSH_HOME/cache/dsh-openers/icons/`, and one entry is keyed by the exe path
 * plus the file's modification time and size, so replacing an executable makes
 * its old entry unreachable without any explicit invalidation.
 *
 * The cache is a best-effort accelerator: reads answer `null` for anything
 * missing, unreadable, or corrupt, and writes are atomic (temporary file plus
 * rename) and never throw, so a broken cache can cost an extraction but can
 * never fail a route.
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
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
   * Read one cached icon.
   * @param exe - absolute executable path.
   * @param stat - the executable's current modification time and size.
   * @returns the cached PNG bytes, or null when there is no usable entry.
   */
  read(exe: string, stat: ExeFileStat): Uint8Array | null
  /**
   * Store one extracted icon; failures are swallowed because caching is optional.
   * @param exe - absolute executable path.
   * @param stat - the executable's modification time and size at extraction.
   * @param bytes - PNG bytes produced by the extractor.
   */
  write(exe: string, stat: ExeFileStat, bytes: Uint8Array): void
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

/** Counter making one write's temporary file unique inside this process. */
let temporarySequence = 0

/**
 * The file name one executable version is cached under: a SHA-256 over the exe
 * path, its modification time, and its size.
 * @param exe - absolute executable path.
 * @param stat - the executable's modification time and size.
 * @returns the stable cache file name.
 */
export function iconCacheFileName(exe: string, stat: ExeFileStat): string {
  const key = createHash('sha256').update(`${exe}\u0000${stat.mtimeMs}\u0000${stat.size}`).digest('hex')
  return `${key}.png`
}

/**
 * Build the exe icon cache.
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

  return {
    read(exe, stat) {
      try {
        const bytes = fileSystem.readFile(cachePath(exe, stat))
        // A cache file that is not PNG is corrupt, not a usable icon.
        return isPngBytes(bytes) ? bytes : null
      } catch {
        return null
      }
    },
    write(exe, stat, bytes) {
      const final = cachePath(exe, stat)
      temporarySequence += 1
      const temporary = join(options.directory, `.${basename(final)}.${process.pid}.${temporarySequence}.tmp`)
      try {
        fileSystem.mkdir(options.directory)
        fileSystem.writeFile(temporary, bytes)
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
