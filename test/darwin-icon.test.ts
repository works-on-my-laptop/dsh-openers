/**
 * macOS program icon tests (R03.9, R03.11).
 *
 * The icns parser, the Info.plist reader, and the bundle lookup are driven
 * through injected seams, so the whole chain runs on any host. The `plutil`
 * helper is exercised through an injected spawn, so no macOS tool is needed; the
 * last describe is the real-machine half and runs only on macOS, where a system
 * application bundle must yield a PNG icon.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  createDarwinPlatform,
  ICNS_PNG_RECORD_PRIORITY,
  type IconSpawnFn,
  type IconSpawnOptions,
  PLUTIL_CONVERT_ARGS,
  PLUTIL_EXE,
  type ProgramIcon,
  readBundleIconName,
  readIcnsPng,
  readPlistDocument,
} from '../src/host/platform'

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const

const BUNDLE = '/Applications/Demo.app'
const PLIST_PATH = posix.join(BUNDLE, 'Contents', 'Info.plist')
const ICON_FILE = posix.join(BUNDLE, 'Contents', 'Resources', 'AppIcon.icns')

const ENV: NodeJS.ProcessEnv = {
  PATH: '/usr/bin',
  HOME: '/Users/demo',
  SSH_AUTH_SOCK: '/tmp/agent.sock',
  GITHUB_TOKEN: 'ghp_example',
}

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-darwin-icon-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop()
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  }
})

/** One minimal PNG payload: the file signature plus a marker byte. */
function pngBytes(marker = 0): Uint8Array {
  return new Uint8Array([...PNG_SIGNATURE, marker])
}

/** One icns record: a four-byte type, the length including this header, then the payload. */
function icnsRecord(type: string, payload: Uint8Array): Uint8Array {
  const bytes = new Uint8Array(8 + payload.byteLength)
  bytes.set(new TextEncoder().encode(type), 0)
  new DataView(bytes.buffer).setUint32(4, bytes.byteLength)
  bytes.set(payload, 8)
  return bytes
}

/** One icns container around the given records. */
function icnsFile(...records: readonly Uint8Array[]): Uint8Array {
  const total = 8 + records.reduce((sum, record) => sum + record.byteLength, 0)
  const bytes = new Uint8Array(total)
  bytes.set(new TextEncoder().encode('icns'), 0)
  new DataView(bytes.buffer).setUint32(4, total)
  let offset = 8
  for (const record of records) {
    bytes.set(record, offset)
    offset += record.byteLength
  }
  return bytes
}

/** A JPEG 2000 payload, the other format an `ic*` icns record may carry. */
const JP2_BYTES = new Uint8Array([0x00, 0x00, 0x00, 0x0c, 0x6a, 0x50, 0x20, 0x20, 0x0d, 0x0a, 0x87, 0x0a])

/** One Info.plist document naming the given string entries, as `plutil -convert xml1` writes it. */
function plistDocument(entries: readonly (readonly [string, string])[]): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    ...entries.flatMap(([key, value]) => [`\t<key>${key}</key>`, `\t<string>${value}</string>`]),
    '</dict>',
    '</plist>',
    '',
  ].join('\n')
}

/** One Info.plist document naming the given icon file through `CFBundleIconFile`. */
function plistNaming(iconFile: string): string {
  return plistDocument([['CFBundleIconFile', iconFile]])
}

/** Compare a `ProgramIcon` to the expected PNG bytes; the media type is always asserted. */
function expectIcon(icon: ProgramIcon | null, bytes: Uint8Array): void {
  expect(icon).not.toBeNull()
  if (icon === null) throw new Error('expected an icon')
  expect(icon.mediaType).toBe('image/png')
  expect([...icon.bytes]).toEqual([...bytes])
}

/** Compare one selected icns record to the expected PNG bytes. */
function expectIcnsPng(actual: Uint8Array | null, expected: Uint8Array): void {
  expect(actual).not.toBeNull()
  expect([...(actual ?? [])]).toEqual([...expected])
}

describe('icns PNG record selection (R03.9)', () => {
  it('reads the single PNG record a system bundle ships', () => {
    // The probe on a system application found exactly one record, an `ic13` PNG.
    const png = pngBytes(0x13)

    expectIcnsPng(readIcnsPng(icnsFile(icnsRecord('ic13', png))), png)
  })

  it('pins the priority table to highest resolution first, retina first on a tie', () => {
    expect(ICNS_PNG_RECORD_PRIORITY).toEqual(['ic10', 'ic14', 'ic09', 'ic13', 'ic08', 'ic07', 'ic12', 'ic11'])
  })

  it('picks the highest-priority PNG record wherever it sits in the file', () => {
    const small = pngBytes(0x07)
    const large = pngBytes(0x10)
    const medium = pngBytes(0x09)

    expectIcnsPng(
      readIcnsPng(icnsFile(icnsRecord('ic07', small), icnsRecord('ic10', large), icnsRecord('ic09', medium))),
      large,
    )
  })

  it('prefers the retina record over the plain record of the same pixel size', () => {
    const retina = pngBytes(0x14)
    const plain = pngBytes(0x09)

    expectIcnsPng(readIcnsPng(icnsFile(icnsRecord('ic09', plain), icnsRecord('ic14', retina))), retina)
  })

  it('skips a higher-priority record whose payload is not PNG', () => {
    const png = pngBytes(0x13)

    expectIcnsPng(readIcnsPng(icnsFile(icnsRecord('ic10', JP2_BYTES), icnsRecord('ic13', png))), png)
  })

  it('answers null when no record carries a PNG payload', () => {
    const legacy = new Uint8Array([0x00, 0x00, 0x00, 0x01])
    const file = icnsFile(icnsRecord('is32', legacy), icnsRecord('ic10', JP2_BYTES), icnsRecord('it32', legacy))

    expect(readIcnsPng(file)).toBeNull()
  })

  it('ignores a PNG payload carried by a record type outside the table', () => {
    expect(readIcnsPng(icnsFile(icnsRecord('zzzz', pngBytes())))).toBeNull()
  })

  it('answers null for an empty or non-icns file', () => {
    const wrongSignature = icnsFile(icnsRecord('ic13', pngBytes()))
    wrongSignature[0] = 0x00

    expect(readIcnsPng(new Uint8Array())).toBeNull()
    expect(readIcnsPng(new TextEncoder().encode('icns'))).toBeNull()
    expect(readIcnsPng(wrongSignature)).toBeNull()
  })

  it('answers null when the declared total length runs past the file', () => {
    const truncated = icnsFile(icnsRecord('ic13', pngBytes()))
    new DataView(truncated.buffer).setUint32(4, truncated.byteLength + 1)

    expect(readIcnsPng(truncated)).toBeNull()
  })

  it('stops at a record whose length overruns the container', () => {
    const bytes = icnsFile(icnsRecord('ic13', pngBytes()))
    new DataView(bytes.buffer).setUint32(12, bytes.byteLength)

    expect(readIcnsPng(bytes)).toBeNull()
  })
})

describe('bundle icon name from Info.plist (R03.9)', () => {
  it('reads CFBundleIconFile', () => {
    expect(readBundleIconName(plistNaming('AppIcon'))).toBe('AppIcon')
  })

  it('falls back to CFBundleIconName when CFBundleIconFile is absent', () => {
    expect(readBundleIconName(plistDocument([['CFBundleIconName', 'NamedIcon']]))).toBe('NamedIcon')
  })

  it('prefers CFBundleIconFile when both keys are present', () => {
    const xml = plistDocument([
      ['CFBundleIconName', 'NamedIcon'],
      ['CFBundleIconFile', 'AppIcon'],
    ])

    expect(readBundleIconName(xml)).toBe('AppIcon')
  })

  it('falls back past an empty CFBundleIconFile value', () => {
    const xml = plistDocument([
      ['CFBundleIconFile', ''],
      ['CFBundleIconName', 'NamedIcon'],
    ])

    expect(readBundleIconName(xml)).toBe('NamedIcon')
  })

  it('answers null when the icon keys carry no string value', () => {
    const xml = [
      '<plist version="1.0">',
      '<dict>',
      '<key>CFBundleIconFile</key>',
      '<integer>7</integer>',
      '<key>CFBundleIconName</key>',
      '<true/>',
      '</dict>',
      '</plist>',
    ].join('\n')

    expect(readBundleIconName(xml)).toBeNull()
  })

  it('decodes XML entities in the value', () => {
    expect(readBundleIconName(plistNaming('Demo&amp;Co&#65;Icon'))).toBe('Demo&CoAIcon')
  })

  it('answers null for a truncated document, and never throws', () => {
    expect(readBundleIconName('<plist><dict><key>CFBundleIconFile</key><string>AppIcon')).toBeNull()
    expect(readBundleIconName('')).toBeNull()
    expect(readBundleIconName('<plist/>')).toBeNull()
  })

  it('does not mistake a string value spelling a key for the key itself', () => {
    const xml = ['<plist version="1.0">', '<dict>', '<string>CFBundleIconFile</string>', '</dict>', '</plist>'].join(
      '\n',
    )

    expect(readBundleIconName(xml)).toBeNull()
  })
})

describe('macOS adapter program icon (R03.9, R03.11)', () => {
  interface BundlePlatform {
    readonly platform: ReturnType<typeof createDarwinPlatform>
    readonly plistReads: string[]
    readonly iconReads: string[]
  }

  function createBundlePlatform(
    files: Readonly<Record<string, Uint8Array>>,
    plist: string | null,
    isDirectory: (path: string) => boolean = (path) => path === BUNDLE,
  ): BundlePlatform {
    const plistReads: string[] = []
    const iconReads: string[] = []
    const platform = createDarwinPlatform({
      isDirectory,
      readInfoPlist: async (path) => {
        plistReads.push(path)
        return plist
      },
      iconFileSystem: {
        readFile(path) {
          iconReads.push(path)
          const file = files[path]
          if (file === undefined) throw new Error(`ENOENT: ${path}`)
          return file
        },
      },
    })
    return { platform, plistReads, iconReads }
  }

  it('reads the icns the bundle plist names and reports it as image/png', async () => {
    const png = pngBytes(0x13)
    const { platform, plistReads, iconReads } = createBundlePlatform(
      { [ICON_FILE]: icnsFile(icnsRecord('ic13', png)) },
      plistNaming('AppIcon'),
    )

    expectIcon(await platform.extractProgramIcon(BUNDLE), png)
    expect(plistReads).toEqual([PLIST_PATH])
    expect(iconReads).toEqual([ICON_FILE])
  })

  it('adds the .icns suffix only when the plist name does not carry it', async () => {
    const png = pngBytes(0x08)
    const { platform, iconReads } = createBundlePlatform(
      { [ICON_FILE]: icnsFile(icnsRecord('ic08', png)) },
      plistNaming('AppIcon.icns'),
    )

    expectIcon(await platform.extractProgramIcon(BUNDLE), png)
    expect(iconReads).toEqual([ICON_FILE])
  })

  it('falls back to CFBundleIconName at the adapter level', async () => {
    const png = pngBytes(0x14)
    const { platform } = createBundlePlatform(
      { [ICON_FILE]: icnsFile(icnsRecord('ic14', png)) },
      plistDocument([['CFBundleIconName', 'AppIcon']]),
    )

    expectIcon(await platform.extractProgramIcon(BUNDLE), png)
  })

  it('picks the highest-priority PNG record when the icns has several', async () => {
    const medium = pngBytes(0x09)
    const large = pngBytes(0x10)
    const { platform } = createBundlePlatform(
      { [ICON_FILE]: icnsFile(icnsRecord('ic09', medium), icnsRecord('ic10', large)) },
      plistNaming('AppIcon'),
    )

    expectIcon(await platform.extractProgramIcon(BUNDLE), large)
  })

  it('answers no icon when the plist cannot be read', async () => {
    const { platform, iconReads } = createBundlePlatform({}, null)

    await expect(platform.extractProgramIcon(BUNDLE)).resolves.toBeNull()
    expect(iconReads).toEqual([])
  })

  it('answers no icon when the plist names no icon', async () => {
    const { platform, iconReads } = createBundlePlatform({}, plistDocument([['CFBundleName', 'Demo']]))

    await expect(platform.extractProgramIcon(BUNDLE)).resolves.toBeNull()
    expect(iconReads).toEqual([])
  })

  it('answers no icon when the icns is missing, malformed, or holds no PNG record', async () => {
    const missing = createBundlePlatform({}, plistNaming('AppIcon'))
    const malformed = createBundlePlatform(
      { [ICON_FILE]: new TextEncoder().encode('not an icns file') },
      plistNaming('AppIcon'),
    )
    const noPng = createBundlePlatform({ [ICON_FILE]: icnsFile(icnsRecord('ic13', JP2_BYTES)) }, plistNaming('AppIcon'))

    await expect(missing.platform.extractProgramIcon(BUNDLE)).resolves.toBeNull()
    await expect(malformed.platform.extractProgramIcon(BUNDLE)).resolves.toBeNull()
    await expect(noPng.platform.extractProgramIcon(BUNDLE)).resolves.toBeNull()
  })

  it('answers no icon when the plist names a path instead of a file name', async () => {
    let iconRead = false
    const platform = createDarwinPlatform({
      isDirectory: (path) => path === BUNDLE,
      readInfoPlist: async () => plistNaming('../shared/Icon'),
      iconFileSystem: {
        readFile: () => {
          iconRead = true
          throw new Error('a name with a separator must not be read')
        },
      },
    })

    await expect(platform.extractProgramIcon(BUNDLE)).resolves.toBeNull()
    expect(iconRead).toBe(false)
  })

  it('answers no icon without reading a plist for a target that is not an .app bundle', async () => {
    let plistRead = false
    const platform = createDarwinPlatform({
      isFile: () => true,
      isDirectory: () => false,
      readInfoPlist: async () => {
        plistRead = true
        return plistNaming('AppIcon')
      },
      iconFileSystem: { readFile: () => pngBytes() },
    })

    await expect(platform.extractProgramIcon('/usr/local/bin/demo')).resolves.toBeNull()
    expect(plistRead).toBe(false)
  })

  it('treats a regular file named .app as no bundle', async () => {
    const { platform, plistReads } = createBundlePlatform({}, plistNaming('AppIcon'), () => false)

    await expect(platform.extractProgramIcon(BUNDLE)).resolves.toBeNull()
    expect(plistReads).toEqual([])
  })
})

interface RecordedSpawn {
  command: string
  args: readonly string[]
  options: IconSpawnOptions
}

/** A fake `plutil` spawn: it may write the converted document, then report an exit or an error. */
function createPlistSpawn(outcome: { exitCode?: number; write?: string; output?: string; failWith?: Error } = {}) {
  const calls: RecordedSpawn[] = []
  const spawn: IconSpawnFn = (command, args, options) => {
    calls.push({ command, args, options })
    if (outcome.write !== undefined && outcome.output !== undefined) {
      writeFileSync(outcome.output, outcome.write, 'utf8')
    }
    const child = {
      once(event: 'exit' | 'error', listener: (value?: number | Error | null) => void) {
        if (event === 'exit' && outcome.failWith === undefined) {
          queueMicrotask(() => (listener as (code: number | null) => void)(outcome.exitCode ?? 0))
        }
        if (event === 'error' && outcome.failWith !== undefined) {
          queueMicrotask(() => (listener as (error: Error) => void)(outcome.failWith as Error))
        }
        return undefined
      },
    }
    return child as unknown as ReturnType<IconSpawnFn>
  }
  return { spawn, calls }
}

describe('Info.plist reading through plutil (R03.9)', () => {
  it('converts the plist into a private temporary file and reads it back as XML', async () => {
    const directory = temporaryDirectory()
    const output = join(directory, 'Info.plist')
    const document = plistNaming('AppIcon')
    const { spawn, calls } = createPlistSpawn({ write: document, output })

    const xml = await readPlistDocument(PLIST_PATH, {
      spawn,
      env: ENV,
      createTemporaryDirectory: () => directory,
    })

    expect(xml).toBe(document)
    expect(calls).toHaveLength(1)
    const call = calls[0]
    if (call === undefined) throw new Error('expected one plist spawn call')
    expect(call.command).toBe(PLUTIL_EXE)
    expect(call.command).toBe('plutil')
    expect(call.args).toEqual([...PLUTIL_CONVERT_ARGS, output, PLIST_PATH])
    expect(call.options.stdio).toBe('ignore')
    expect(call.options.env.PATH).toBe('/usr/bin')
    expect(call.options.env.SSH_AUTH_SOCK).toBe('/tmp/agent.sock')
    expect(call.options.env).not.toHaveProperty('GITHUB_TOKEN')
    expect(existsSync(directory)).toBe(false)
  })

  it.each([
    ['a non-zero exit', { exitCode: 1 }],
    ['a process error', { failWith: new Error('spawn plutil ENOENT') }],
    ['no output file', { exitCode: 0 }],
  ] as const)('answers null after %s', async (_case, outcome) => {
    const { spawn, calls } = createPlistSpawn(outcome)

    await expect(
      readPlistDocument(PLIST_PATH, { spawn, env: ENV, createTemporaryDirectory: () => temporaryDirectory() }),
    ).resolves.toBeNull()
    expect(calls).toHaveLength(1)
  })
})

describe('macOS real-machine program icon (R03.9)', () => {
  // A system application bundle is the evidence this rule works end to end:
  // reading its real (often binary) plist, locating the icns, and selecting a
  // PNG record that the route can serve. Finding no icon is a failure, not a skip.
  it.skipIf(process.platform !== 'darwin')(
    'reads a PNG icon out of a system application bundle',
    async () => {
      const applications = [
        '/System/Applications/Safari.app',
        '/Applications/Safari.app',
        '/System/Applications/Utilities/Terminal.app',
        '/Applications/Utilities/Terminal.app',
      ].filter((candidate) => existsSync(candidate))
      expect(applications.length, 'this macOS host has no Safari.app or Terminal.app').toBeGreaterThan(0)

      const platform = createDarwinPlatform()
      let sample: { application: string; icon: ProgramIcon } | undefined
      for (const application of applications) {
        const icon = await platform.extractProgramIcon(application)
        if (icon !== null) {
          sample = { application, icon }
          break
        }
      }
      if (sample === undefined) {
        throw new Error(`no icon came out of any of: ${applications.join(', ')}`)
      }

      expect(sample.icon.bytes.byteLength, `${sample.application} yielded empty icon bytes`).toBeGreaterThan(0)
      expect(sample.icon.mediaType).toBe('image/png')
      expect([...sample.icon.bytes.subarray(0, 8)]).toEqual([...PNG_SIGNATURE])
    },
    20_000,
  )
})
