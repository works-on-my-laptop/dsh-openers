import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { createIconCache, type ExeFileStat, type IconCacheFileSystem, iconCacheFileName } from '../src/host/icon-cache'

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01, 0x02, 0x03])
const STAT: ExeFileStat = { mtimeMs: 1_700_000_000_000, size: 4096 }

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-cache-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop()
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  }
})

/** One cache file name, read back from the directory the cache owns. */
function cachedFiles(directory: string): string[] {
  return readdirSync(directory).filter((name) => name.endsWith('.png'))
}

describe('exe icon cache (R01.12)', () => {
  it('creates the directory, stores PNG bytes under the injected directory, and reads them back', () => {
    const directory = join(temporaryDirectory(), 'cache', 'dsh-openers', 'icons')
    const cache = createIconCache({ directory })
    expect(existsSync(directory)).toBe(false)

    cache.write('C:\\apps\\Code.exe', STAT, PNG_BYTES)

    expect(existsSync(directory)).toBe(true)
    expect(cachedFiles(directory)).toHaveLength(1)
    const bytes = cache.read('C:\\apps\\Code.exe', STAT)
    expect(bytes === null ? null : [...bytes]).toEqual([...PNG_BYTES])
  })

  it('keys an entry by the exe path and its modification time and size', () => {
    const directory = temporaryDirectory()
    const cache = createIconCache({ directory })
    cache.write('C:\\apps\\Code.exe', STAT, PNG_BYTES)

    const replacedTime = cache.read('C:\\apps\\Code.exe', { ...STAT, mtimeMs: STAT.mtimeMs + 1 })
    const replacedSize = cache.read('C:\\apps\\Code.exe', { ...STAT, size: STAT.size + 1 })
    const otherExe = cache.read('C:\\apps\\Other.exe', STAT)

    expect(replacedTime).toBeNull()
    expect(replacedSize).toBeNull()
    expect(otherExe).toBeNull()
    expect(cache.read('C:\\apps\\Code.exe', STAT)).not.toBeNull()
  })

  it('treats a corrupt cache entry as a miss', () => {
    const directory = temporaryDirectory()
    const cache = createIconCache({ directory })
    cache.write('C:\\apps\\Code.exe', STAT, PNG_BYTES)
    const [fileName] = cachedFiles(directory)
    if (fileName === undefined) throw new Error('expected one cache file')
    writeFileSync(join(directory, fileName), new Uint8Array([0x00, 0x01, 0x02, 0x03]))

    expect(cache.read('C:\\apps\\Code.exe', STAT)).toBeNull()
  })

  it('treats an unreadable cache entry as a miss instead of throwing', () => {
    const directory = temporaryDirectory()
    const cache = createIconCache({
      directory,
      fileSystem: {
        readFile: () => {
          throw new Error('EACCES: permission denied')
        },
      },
    })

    expect(cache.read('C:\\apps\\Code.exe', STAT)).toBeNull()
  })

  it('writes through a temporary file and renames it into place', () => {
    const directory = temporaryDirectory()
    const calls: string[] = []
    let temporaryPath = ''
    let finalPath = ''
    const fileSystem: IconCacheFileSystem = {
      mkdir: (path) => {
        calls.push(`mkdir:${path}`)
        mkdirSync(path, { recursive: true })
      },
      readFile: () => PNG_BYTES,
      writeFile: (path, bytes) => {
        calls.push(`write:${path}`)
        temporaryPath = path
        writeFileSync(path, bytes)
      },
      rename: (from, to) => {
        calls.push(`rename:${from}->${to}`)
        finalPath = to
      },
      unlink: (path) => {
        calls.push(`unlink:${path}`)
      },
    }
    const cache = createIconCache({ directory, fileSystem })

    cache.write('C:\\apps\\Code.exe', STAT, PNG_BYTES)

    expect(calls[0]).toBe(`mkdir:${directory}`)
    expect(calls).toHaveLength(3)
    expect(temporaryPath).not.toBe(finalPath)
    expect(temporaryPath.startsWith(join(directory, '.'))).toBe(true)
    expect(finalPath).toBe(join(directory, iconCacheFileName('C:\\apps\\Code.exe', STAT)))
    expect(calls[2]).toBe(`rename:${temporaryPath}->${finalPath}`)
  })

  it('never fails a caller when the cache itself cannot write', () => {
    const directory = temporaryDirectory()
    const writes: string[] = []
    const cache = createIconCache({
      directory,
      fileSystem: {
        mkdir: () => {
          throw new Error('EACCES: permission denied')
        },
        writeFile: (path) => {
          writes.push(path)
        },
      },
    })

    expect(() => cache.write('C:\\apps\\Code.exe', STAT, PNG_BYTES)).not.toThrow()
    expect(writes).toEqual([])
  })
})
