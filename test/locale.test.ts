/**
 * Locale and plugin-display contract (R01.19). The two dictionaries are the
 * single source of UI copy: their key sets must stay identical, the explicit
 * key list below pins every visible surface, the components may not hard-code
 * Chinese, and the plugin metadata and detail document must describe what the
 * installed plugin actually does.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { describe, expect, it } from 'vitest'
import en from '../locale/en.json'
import zh from '../locale/zh.json'
import { OPENER_REASONS } from '../src/shared/opener-fields'

const root = process.cwd()

/** The part of a locale file that is copy rather than display metadata. */
function copyKeys(file: Record<string, unknown>): string[] {
  return Object.keys(file)
    .filter((key) => key !== 'meta')
    .sort()
}

/** Every surface the installed plugin renders; each needs a key. */
const REQUIRED_UI_KEYS = [
  // Settings page frame.
  'section.label',
  'section.description',
  // Opener list.
  'openers.title',
  'openers.empty',
  'openers.unavailable',
  'openers.add',
  'openers.toggle',
  'openers.moveUpLabel',
  'openers.moveDownLabel',
  'openers.editLabel',
  'openers.deleteLabel',
  // Add/edit form.
  'openers.form.addTitle',
  'openers.form.editTitle',
  'openers.form.name',
  'openers.form.exe',
  'openers.form.exeHint',
  'openers.form.args',
  'openers.form.argsHint',
  'openers.form.argsIgnoredBundle',
  'openers.form.argsIgnoredSaved',
  'openers.form.icon',
  'openers.form.iconHint',
  'openers.form.iconPreview',
  'openers.form.enabled',
  'openers.form.save',
  'openers.form.saving',
  'openers.form.cancel',
  'openers.form.close',
  // Delete confirmation.
  'openers.delete.title',
  'openers.delete.message',
  'openers.delete.confirm',
  'openers.delete.cancel',
  // Opener write errors.
  'openers.error.generic',
  'openers.error.conflict',
  'openers.error.saveFailed',
  'openers.error.writeConflict',
  // Entry points and their display modes.
  'entries.title',
  'entries.group.buttons',
  'entries.group.menus',
  'entries.headerButton',
  'entries.heroButton',
  'entries.sessionHeader',
  'entries.workspaceRow',
  'entries.mode.hidden',
  'entries.mode.menu',
  'entries.mode.flat',
  'entries.modeGroup',
  'entries.error.saveFailed',
  'entries.error.conflict',
  'entries.error.invalid',
  // Button entries and context-menu rows.
  'header.open',
  'header.openTitle',
  'header.openWith',
  'menu.openWith',
  'menu.configError',
  'menu.configErrorExplanation',
  'menu.configErrorUnavailable',
  // Config section.
  'config.title',
  'config.loading',
  'config.error',
  'config.error.invalid',
  'config.error.unsupported',
  'config.errorHint',
  'config.copy',
  'config.copied',
  'config.copyFailed',
  'config.open',
  'config.reload',
  'config.error.issue',
  'config.error.issueMessage',
  // Failure dialog and its copy text.
  'failure.title',
  'failure.field.type',
  'failure.field.opener',
  'failure.field.directory',
  'failure.field.raw',
  'failure.copy',
  'failure.copied',
  'failure.copyFailed',
  'failure.retry',
  'failure.retrying',
  'failure.openConfig',
  'failure.dismiss',
  'failure.copy.heading',
  'failure.copy.type',
  'failure.copy.opener',
  'failure.copy.directory',
  'failure.copy.error',
  'failure.copy.code',
  'failure.type.unknown',
] as const

/** Every TypeScript source file under `src/client`, recursively. */
function clientSources(): string[] {
  const files: string[] = []
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) {
        walk(path)
      } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
        files.push(path)
      }
    }
  }
  walk(join(root, 'src', 'client'))
  return files
}

/** Read one repository file as UTF-8. */
function read(path: string): string {
  return readFileSync(join(root, path), 'utf8')
}

const META_KEYS = ['title', 'description', 'detail'] as const

describe('locale files', () => {
  it('has the same UI key set in Chinese and English', () => {
    const zhKeys = copyKeys(zh)
    expect(zhKeys.length).toBeGreaterThan(0)
    expect(zhKeys).toEqual(copyKeys(en))
    for (const key of zhKeys) {
      expect(zh[key as keyof typeof zh], `missing zh ${key}`).toEqual(expect.any(String))
      expect(en[key as keyof typeof en], `missing en ${key}`).toEqual(expect.any(String))
    }
  })

  it('covers the explicit key list for every visible surface', () => {
    const keys = new Set(copyKeys(zh))
    for (const key of REQUIRED_UI_KEYS) expect(keys.has(key), `missing required key ${key}`).toBe(true)
  })

  it('resolves every literal translation key the client calls', () => {
    const keys = new Set<string>()
    for (const path of clientSources()) {
      for (const match of readFileSync(path, 'utf8').matchAll(/\bt\(\s*'([^']+)'/gu)) {
        if (match[1] !== undefined) keys.add(match[1])
      }
    }
    expect(keys.size).toBeGreaterThan(20)
    for (const key of keys) {
      expect((zh as Record<string, unknown>)[key], `missing zh ${key}`).toEqual(expect.any(String))
      expect((en as Record<string, unknown>)[key], `missing en ${key}`).toEqual(expect.any(String))
    }
  })

  it('has a localized message for every opener validation reason', () => {
    for (const reason of OPENER_REASONS) {
      const key = `openers.error.reason.${reason}`
      expect(zh[key as keyof typeof zh]).toEqual(expect.any(String))
      expect(en[key as keyof typeof en]).toEqual(expect.any(String))
    }
  })

  it.each([
    ['zh', zh],
    ['en', en],
  ])('has complete display metadata in %s', (_language, file) => {
    expect(Object.keys(file.meta).sort()).toEqual([...META_KEYS].sort())
    expect(file.meta.title).toEqual(expect.any(String))
    expect(file.meta.description).toEqual(expect.any(String))
    expect(file.meta.detail).toBe('docs/ARCHITECTURE.md')
    expect(file.meta.title.trim()).not.toBe('')
    expect(file.meta.description.trim()).not.toBe('')
    expect(file.meta.title).toBe(file.meta.title.trim())
    expect(file.meta.description).toBe(file.meta.description.trim())
  })

  it('writes English display copy in sentence case and Chinese copy in Chinese', () => {
    expect(en.meta.title).toMatch(/^[A-Z]/u)
    expect(en.meta.description).toMatch(/^[A-Z]/u)
    expect(en.meta.title).not.toMatch(/[\u4e00-\u9fff]/u)
    expect(en.meta.description).not.toMatch(/[\u4e00-\u9fff]/u)
    expect(zh.meta.title).toMatch(/[\u4e00-\u9fff]/u)
    expect(zh.meta.description).toMatch(/[\u4e00-\u9fff]/u)
    expect(zh.meta.title).not.toBe(en.meta.title)
    expect(zh.meta.description).not.toBe(en.meta.description)
  })

  it('names the plugin 工作区打开方式 in Chinese metadata (R02.18)', () => {
    expect(zh.meta.title).toBe('工作区打开方式')
    expect(en.meta.title).toBe('Workspace openers')
    expect(zh.meta.title).not.toBe(en.meta.title)
  })

  it('retires the v1 terms from every dictionary value and the plugin metadata (R02.17)', () => {
    for (const [language, file] of [
      ['zh', zh],
      ['en', en],
    ] as const) {
      const surfaces: [string, string][] = copyKeys(file).map((key) => [
        `${language} ${key}`,
        String((file as Record<string, unknown>)[key]),
      ])
      surfaces.push(
        [`${language} meta.title`, file.meta.title],
        [`${language} meta.description`, file.meta.description],
      )

      for (const [name, value] of surfaces) {
        expect(value, name).not.toContain('打开器')
        expect(value, name).not.toContain('用 dsh-openers 打开')
        expect(value, name).not.toContain('Open with dsh-openers')
      }
    }
  })

  it('points meta.detail at an existing plain-Markdown document inside the package', () => {
    for (const file of [en, zh]) {
      expect(file.meta.detail).toMatch(/^docs\/[^/]+\.md$/u)
      expect(existsSync(join(root, file.meta.detail))).toBe(true)
    }
  })

  it('ships a renderable icon through the package export', () => {
    const manifest = JSON.parse(read('package.json')) as { exports: Record<string, string>; files: string[] }
    const iconPath = manifest.exports['./icon'] ?? ''
    expect(iconPath.startsWith('./')).toBe(true)

    const absolute = join(root, iconPath.slice(2))
    expect(existsSync(absolute)).toBe(true)
    expect(statSync(absolute).size).toBeLessThanOrEqual(256 * 1024)

    const svg = readFileSync(absolute, 'utf8')
    expect(svg).toMatch(/^<svg[\s>]/u)
    expect(svg).toMatch(/viewBox="[^"]+"/u)
    expect(svg).toContain('</svg>')
    // A static image only: no script, no external fetch, no embedded document.
    expect(svg).not.toMatch(/<script|<foreignObject|onload=|javascript:/iu)
    expect(manifest.files).toContain(iconPath.slice(2))
  })
})

describe('detail document (R01.19)', () => {
  it('describes the shipped behavior instead of pointing at a later ticket', () => {
    const detail = read(en.meta.detail)

    expect(detail).toMatch(/^# /u)
    expect(detail).not.toMatch(/later ticket|not yet implemented|still being built|arrives in a (later|future)/iu)
  })
})

describe('client copy (R01.19)', () => {
  it('finds the client sources it audits', () => {
    expect(clientSources().length).toBeGreaterThan(10)
  })

  it('keeps Chinese copy out of every client source file', () => {
    for (const path of clientSources()) {
      expect(readFileSync(path, 'utf8'), `Chinese copy in ${relative(root, path)}`).not.toMatch(/[\u4e00-\u9fff]/u)
    }
  })
})
