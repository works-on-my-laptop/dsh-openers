/**
 * Filesystem path checks behind the platform seam. `isDirectory`, `isFile`, and
 * `exists` only answer structural questions (`stat`), never launch anything.
 */
import { statSync } from 'node:fs'

/**
 * Whether a path names an existing directory.
 * @param path - candidate path.
 * @returns true only for an existing directory.
 */
export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    // ENOENT/EACCES/ENOTDIR all mean the same thing here: not a directory.
    return false
  }
}

/**
 * Whether a path names an existing file.
 * @param path - candidate path.
 * @returns true only for an existing regular file.
 */
export function isFile(path: string): boolean {
  try {
    return statSync(path).isFile()
  } catch {
    // Missing or unreadable: the opener is simply unavailable.
    return false
  }
}

/**
 * Whether a path names anything on disk, regardless of its type. Validation uses
 * this to tell "does not exist" from "exists but cannot be launched here".
 * @param path - candidate path.
 * @returns true for any existing path, directories included.
 */
export function exists(path: string): boolean {
  try {
    statSync(path)
    return true
  } catch {
    // ENOENT/EACCES/ENOTDIR all mean the same thing here: nothing is there.
    return false
  }
}
