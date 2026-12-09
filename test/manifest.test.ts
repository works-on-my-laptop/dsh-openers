import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { OPEN_WITH_GLYPH_PATHS } from '../src/client/glyph'

const root = process.cwd()

/**
 * Read one repository file.
 * @param path - repository-relative path.
 * @returns the file text.
 */
function read(path: string): string {
  return readFileSync(join(root, path), 'utf8')
}

describe('package manifest', () => {
  it('declares the bundle patch, the web client entry, and the publish surface', () => {
    const manifest = JSON.parse(read('package.json')) as {
      type: string
      exports: Record<string, string>
      files: string[]
      dsh: { bundle: { patch: string }; client: { platform: string; immediately: boolean; inject: string[] } }
    }

    expect(manifest.type).toBe('module')
    expect(manifest.exports).toEqual({
      '.': './dist/index.js',
      './client': './dist/client.js',
      './locale/*.json': './locale/*.json',
      './icon': './icon.svg',
    })
    expect(manifest.files).toEqual(['dist', 'locale', 'docs', 'icon.svg', 'cordis.patch.yml'])
    expect(manifest.dsh.bundle.patch).toBe('./cordis.patch.yml')
    expect(manifest.dsh.client).toMatchObject({ platform: 'web', immediately: true })
    expect(manifest.dsh.client.inject).toEqual([
      '@deepseek-ai/dsh-client-ui-context-menu',
      '@deepseek-ai/dsh-client-ui-session',
      '@deepseek-ai/dsh-client-ui-settings',
      '@deepseek-ai/dsh-client-locale',
    ])

    const patch = read('cordis.patch.yml')
    expect(patch).toContain('id: dsh-openers')
    expect(patch).toContain('name: dsh-openers')
  })
})

describe('plugin icon glyph (R02.10)', () => {
  it('uses the same open-with glyph paths as the inline entry button', () => {
    const manifest = JSON.parse(read('package.json')) as { exports: Record<string, string> }
    const iconPath = manifest.exports['./icon'] ?? ''
    const svg = read(iconPath.replace(/^\.\//u, ''))

    expect(svg).toMatch(/viewBox="0 0 16 16"/u)
    const paths = [...svg.matchAll(/\sd="([^"]*)"/gu)].map((match) => match[1])
    expect(paths).toEqual([...OPEN_WITH_GLYPH_PATHS])
  })
})

describe('build outputs', () => {
  it('ships an ESM Host bundle exporting apply and the injected services', async () => {
    const source = read('dist/index.js')
    expect(source).toContain('export {')
    expect(source).toContain('function apply(')

    const host = (await import(/* @vite-ignore */ new URL('../dist/index.js', import.meta.url).href)) as {
      apply?: unknown
      inject?: unknown
    }
    expect(typeof host.apply).toBe('function')
    expect(host.inject).toEqual(['webServer', 'connection'])
  })

  it('ships a single-file client loader bundle that imports no Harness runtime package', () => {
    const source = read('dist/client.js')
    expect(source).toContain('window.__ModuleLoader__.load(')
    expect(source).toContain('factory(require)')
    expect(source).toContain('id: "dsh-openers"')
    expect(source).not.toContain('@deepseek-ai/')
    expect(source).not.toMatch(/^\s*import\s/m)
    expect(source).not.toMatch(/\bfrom\s+["']react/)

    const requested = [
      ...new Set(
        [...source.matchAll(/require\("([^"]+)"\)/g)].flatMap((match) => (match[1] === undefined ? [] : [match[1]])),
      ),
    ]
    expect(requested.sort()).toEqual(['react', 'react-dom', 'react/jsx-runtime'])
  })
})

describe('client styling', () => {
  it('uses DSH theme tokens instead of raw colors', () => {
    const styles = read('src/client/styles.ts')
    expect(styles).not.toMatch(/#[0-9a-fA-F]{3,8}/)
    expect(styles).not.toMatch(/\b(?:rgb|rgba|hsl|hsla)\(/)
  })
})
