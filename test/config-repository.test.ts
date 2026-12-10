import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { type ConfigFileSystem, createConfigRepository } from '../src/host/config-repository'
import type { Platform } from '../src/host/platform'

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-repo-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop()
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  }
})

function fakePlatform(availableFiles: readonly string[] = []): Platform {
  const files = new Set(availableFiles)
  return {
    kind: 'windows',
    isAbsolute: () => true,
    isDirectory: () => true,
    isFile: (path) => files.has(path),
    exists: (path) => files.has(path),
    isLaunchable: (path) => files.has(path),
    launch: async () => {},
    extractProgramIcon: async () => null,
    openConfig: async () => {},
  }
}

function repositoryAt(
  configPath: string,
  availableFiles: readonly string[] = [],
  fileSystem?: Partial<ConfigFileSystem>,
) {
  return createConfigRepository({
    configPath,
    platform: fakePlatform(availableFiles),
    ...(fileSystem === undefined ? {} : { fileSystem }),
  })
}

const ENTRIES = {
  headerButton: 'flat',
  heroButton: 'flat',
  sessionHeader: 'menu',
  workspaceRow: 'menu',
} as const

function validDocument() {
  return {
    version: 1,
    revision: 3,
    openers: [
      {
        id: 'vscode',
        name: 'VS Code',
        exe: 'C:\\apps\\Code.exe',
        args: ['{path}'],
        icon: null,
        enabled: true,
      },
      {
        id: 'fork',
        name: 'Fork',
        exe: 'C:\\apps\\Fork.exe',
        args: [],
        icon: null,
        enabled: false,
      },
    ],
    entries: ENTRIES,
  }
}

function writeConfig(configPath: string, value: unknown): void {
  writeFileSync(configPath, typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

describe('config repository (R01.1, R01.11, R01.17)', () => {
  it('reads a missing file as the empty default document without creating it', () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'plugins', 'dsh-openers', 'settings.json')

    const result = repositoryAt(configPath).read()

    expect(result).toEqual({
      ok: true,
      view: {
        revision: 0,
        configPath,
        platform: 'windows',
        entries: ENTRIES,
        openers: [],
      },
    })
    expect(existsSync(configPath)).toBe(false)
  })

  it('marks availability per opener and keeps disabled openers in the view', () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeConfig(configPath, validDocument())

    const result = repositoryAt(configPath, ['C:\\apps\\Code.exe']).read()

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected the document to be valid')
    expect(result.view.revision).toBe(3)
    expect(result.view.openers).toEqual([
      {
        id: 'vscode',
        name: 'VS Code',
        exe: 'C:\\apps\\Code.exe',
        args: ['{path}'],
        icon: null,
        enabled: true,
        available: true,
      },
      {
        id: 'fork',
        name: 'Fork',
        exe: 'C:\\apps\\Fork.exe',
        args: [],
        icon: null,
        enabled: false,
        available: false,
      },
    ])
  })

  it('removes quotes a hand-edited config leaves around a path', () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeConfig(configPath, {
      ...validDocument(),
      openers: [
        {
          id: 'vscode',
          name: 'VS Code',
          exe: '"C:\\apps\\Code.exe"',
          args: ['{path}'],
          icon: "'C:\\icons\\code.png'",
          enabled: true,
        },
      ],
    })

    const result = repositoryAt(configPath, ['C:\\apps\\Code.exe']).read()

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected the document to be valid')
    expect(result.view.openers[0]).toMatchObject({
      exe: 'C:\\apps\\Code.exe',
      icon: 'C:\\icons\\code.png',
      available: true,
    })
  })

  it('rejects a document whose quoted path is empty once the quotes come off', () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeConfig(configPath, {
      ...validDocument(),
      openers: [{ id: 'vscode', name: 'VS Code', exe: '""', args: [], icon: null, enabled: true }],
    })

    const result = repositoryAt(configPath).read()

    expect(result.ok).toBe(false)
    if (result.ok) throw new Error('expected the document to be rejected')
    expect(result.code).toBe('config-invalid')
  })

  it('reads the file again on every read, so an external edit takes effect without a reload', () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    const repository = repositoryAt(configPath)

    writeConfig(configPath, { ...validDocument(), revision: 1 })
    const first = repository.read()
    writeConfig(configPath, { ...validDocument(), revision: 2 })
    const second = repository.read()

    expect(first.ok && first.view.revision).toBe(1)
    expect(second.ok && second.view.revision).toBe(2)
  })

  it('rejects an empty file as invalid JSON', () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeFileSync(configPath, '', 'utf8')

    const result = repositoryAt(configPath).read()

    expect(result).toMatchObject({ ok: false, code: 'config-invalid' })
    if (result.ok) throw new Error('expected a failure')
    expect(result.message).toEqual(expect.any(String))
  })

  it('rejects unparseable JSON as a structured failure', () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeConfig(configPath, '{ "version": 1, ')

    expect(repositoryAt(configPath).read()).toMatchObject({ ok: false, code: 'config-invalid' })
  })

  it('rejects a document whose shape does not match the schema', () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeConfig(configPath, {
      version: 1,
      revision: 0,
      openers: [{ id: 'vscode', name: 'VS Code', exe: 'C:\\apps\\Code.exe', args: [] }],
      entries: ENTRIES,
    })

    const result = repositoryAt(configPath).read()

    expect(result).toMatchObject({ ok: false, code: 'config-invalid' })
  })

  it('rejects a non-object document', () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeConfig(configPath, '[]')

    expect(repositoryAt(configPath).read()).toMatchObject({ ok: false, code: 'config-invalid' })
  })

  it('reports an unsupported version separately from an invalid document', () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeConfig(configPath, { ...validDocument(), version: 2 })

    const result = repositoryAt(configPath).read()

    expect(result).toMatchObject({ ok: false, code: 'config-version-unsupported' })
    if (result.ok) throw new Error('expected a failure')
    expect(result.message).toContain('2')
  })

  it('treats a missing or non-integer version as an invalid document', () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeConfig(configPath, { ...validDocument(), version: undefined })

    expect(repositoryAt(configPath).read()).toMatchObject({ ok: false, code: 'config-invalid' })

    writeConfig(configPath, { ...validDocument(), version: 1.5 })
    expect(repositoryAt(configPath).read()).toMatchObject({ ok: false, code: 'config-invalid' })
  })

  it('includes the config path in a failure so the settings page can show it', () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeConfig(configPath, '{ "version": 1, ')

    const result = repositoryAt(configPath).read()

    expect(result).toMatchObject({ ok: false, code: 'config-invalid', details: { configPath } })
  })
})

describe('config repository writes (R01.16)', () => {
  const NEW_ENTRIES = { ...ENTRIES, headerButton: 'menu', workspaceRow: 'flat' } as const

  it('creates the directory and file on the first write and increments the revision', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'plugins', 'dsh-openers', 'settings.json')
    const repository = repositoryAt(configPath)

    const result = await repository.saveEntries(NEW_ENTRIES, 0)

    expect(result).toEqual({
      ok: true,
      view: { revision: 1, configPath, platform: 'windows', entries: NEW_ENTRIES, openers: [] },
    })
    expect(existsSync(configPath)).toBe(true)
    expect(JSON.parse(readFileSync(configPath, 'utf8'))).toEqual({
      version: 1,
      revision: 1,
      openers: [],
      entries: NEW_ENTRIES,
    })
  })

  it('keeps the openers, marks their availability, and writes a complete document', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeConfig(configPath, validDocument())
    const repository = repositoryAt(configPath, ['C:\\apps\\Code.exe'])

    const result = await repository.saveEntries(NEW_ENTRIES, 3)

    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error('expected the write to succeed')
    expect(result.view.revision).toBe(4)
    expect(result.view.openers.map((opener) => opener.available)).toEqual([true, false])

    const persisted = JSON.parse(readFileSync(configPath, 'utf8')) as {
      revision: number
      entries: unknown
      openers: readonly Record<string, unknown>[]
    }
    expect(persisted.revision).toBe(4)
    expect(persisted.entries).toEqual(NEW_ENTRIES)
    expect(persisted.openers).toEqual(validDocument().openers)
  })

  it('refuses a stale revision with a 409 conflict and leaves the file byte-identical', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeConfig(configPath, validDocument())
    const before = readFileSync(configPath, 'utf8')

    const result = await repositoryAt(configPath).saveEntries(NEW_ENTRIES, 2)

    expect(result).toEqual({
      ok: false,
      code: 'revision-conflict',
      message: expect.any(String),
      details: { revision: 3 },
    })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('never overwrites an existing invalid document', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeFileSync(configPath, '{ "version": 1, ', 'utf8')
    const before = readFileSync(configPath, 'utf8')

    const result = await repositoryAt(configPath).saveEntries(NEW_ENTRIES, 0)

    expect(result).toMatchObject({ ok: false, code: 'config-invalid' })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('never overwrites a document with an unsupported version', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeConfig(configPath, { ...validDocument(), version: 2 })
    const before = readFileSync(configPath, 'utf8')

    const result = await repositoryAt(configPath).saveEntries(NEW_ENTRIES, 3)

    expect(result).toMatchObject({ ok: false, code: 'config-version-unsupported' })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
  })

  it('leaves the previous bytes in place when the replace fails', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeConfig(configPath, validDocument())
    const before = readFileSync(configPath, 'utf8')
    const repository = repositoryAt(configPath, [], {
      rename: () => {
        throw new Error('EPERM: replace refused')
      },
    })

    const result = await repository.saveEntries(NEW_ENTRIES, 3)

    expect(result).toMatchObject({ ok: false, code: 'config-write-failed' })
    expect(readFileSync(configPath, 'utf8')).toBe(before)
    expect(readdirSync(directory)).toEqual(['settings.json'])
  })

  it('serializes concurrent writers so the stale one cannot overwrite the new revision', async () => {
    const directory = temporaryDirectory()
    const configPath = join(directory, 'settings.json')
    writeConfig(configPath, validDocument())
    const repository = repositoryAt(configPath)
    const first = { ...NEW_ENTRIES, sessionHeader: 'hidden' } as const
    const second = { ...NEW_ENTRIES, sessionHeader: 'flat' } as const

    const [firstResult, secondResult] = await Promise.all([
      repository.saveEntries(first, 3),
      repository.saveEntries(second, 3),
    ])

    expect(firstResult.ok).toBe(true)
    expect(secondResult).toMatchObject({
      ok: false,
      code: 'revision-conflict',
      details: { revision: 4 },
    })
    const persisted = JSON.parse(readFileSync(configPath, 'utf8')) as { revision: number; entries: unknown }
    expect(persisted.revision).toBe(4)
    expect(persisted.entries).toEqual(first)
  })
})
