import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '../src/host'
import { PlatformUnsupportedError } from '../src/host/platform'
import { createFakePlatform, createHostContext, request, routeAt } from './support/host'

const OPEN_CONFIG_ROUTE = '/dsh-openers/open-config'

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'dsh-openers-open-config-'))
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop()
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true })
  }
})

function mountOpenConfig(
  options: { rejection?: 401 | 403; fileExists?: boolean; openConfig?: (path: string) => Promise<void> } = {},
) {
  const configPath = join(temporaryDirectory(), 'settings.json')
  const host = createHostContext(options.rejection)
  const fake = createFakePlatform({
    files: options.fileExists === false ? [] : [configPath],
    openConfig: options.openConfig,
  })
  mount(host.ctx, { configPath, platform: fake.platform })
  return { ...host, ...fake, configPath }
}

describe('POST /dsh-openers/open-config (R01.24)', () => {
  it('opens the fixed config path and ignores any client-supplied path', async () => {
    const { routes, configPath, openConfigs } = mountOpenConfig()

    const { response, body } = await request(routeAt(routes, OPEN_CONFIG_ROUTE), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: 'C:\\Windows\\System32\\evil.json' }),
    })

    expect(response.statusCode).toBe(200)
    expect(response.headers['content-type']).toBe('application/json; charset=utf-8')
    expect(response.headers['cache-control']).toBe('no-store')
    expect(JSON.parse(body())).toEqual({ opened: true })
    expect(openConfigs).toEqual([configPath])
  })

  it('still opens the fixed path when the request has no body at all', async () => {
    const { routes, configPath, openConfigs } = mountOpenConfig()

    const { response } = await request(routeAt(routes, OPEN_CONFIG_ROUTE), { method: 'POST' })

    expect(response.statusCode).toBe(200)
    expect(openConfigs).toEqual([configPath])
  })

  it.each([401, 403] as const)('answers %i from the trust fence before opening anything', async (status) => {
    const { routes, openConfigs } = mountOpenConfig({ rejection: status })

    const { response, body } = await request(routeAt(routes, OPEN_CONFIG_ROUTE), { method: 'POST' })

    expect(response.statusCode).toBe(status)
    expect(JSON.parse(body())).toMatchObject({ code: status === 401 ? 'unauthorized' : 'forbidden' })
    expect(openConfigs).toEqual([])
  })

  it('rejects a method other than POST with an allow header', async () => {
    const { routes, openConfigs } = mountOpenConfig()

    const { response, body } = await request(routeAt(routes, OPEN_CONFIG_ROUTE), { method: 'GET' })

    expect(response.statusCode).toBe(405)
    expect(response.headers.allow).toBe('POST')
    expect(JSON.parse(body())).toMatchObject({ code: 'method-not-allowed' })
    expect(openConfigs).toEqual([])
  })

  it('reports a missing config file instead of asking the platform to open it', async () => {
    const { routes, openConfigs } = mountOpenConfig({ fileExists: false })

    const { response, body } = await request(routeAt(routes, OPEN_CONFIG_ROUTE), { method: 'POST' })

    expect(response.statusCode).toBe(404)
    const error = JSON.parse(body()) as { code: string; details?: { configPath?: string } }
    expect(error.code).toBe('config-not-found')
    expect(error.details?.configPath).toEqual(expect.any(String))
    expect(openConfigs).toEqual([])
  })

  it('answers a clear unsupported failure on a platform without open-config', async () => {
    const { routes } = mountOpenConfig({
      openConfig: async () => {
        throw new PlatformUnsupportedError('opening the config file is not supported on darwin')
      },
    })

    const { response, body } = await request(routeAt(routes, OPEN_CONFIG_ROUTE), { method: 'POST' })

    expect(response.statusCode).toBe(501)
    const error = JSON.parse(body()) as { code: string; message: string }
    expect(error.code).toBe('unsupported')
    expect(error.message).toContain('darwin')
  })

  it('answers a technical open failure with a reason the dialog can show', async () => {
    const { routes } = mountOpenConfig({
      openConfig: async () => {
        throw new Error('Start-Process: the file association is missing')
      },
    })

    const { response, body } = await request(routeAt(routes, OPEN_CONFIG_ROUTE), { method: 'POST' })

    expect(response.statusCode).toBe(502)
    const error = JSON.parse(body()) as { code: string; details?: { reason?: string } }
    expect(error.code).toBe('open-config-failed')
    expect(error.details?.reason).toBe('Start-Process: the file association is missing')
  })

  it('unregisters the route when the plugin effects are disposed', () => {
    const { routes, disposeAll } = mountOpenConfig()
    expect(routes.some((route) => route.path === OPEN_CONFIG_ROUTE)).toBe(true)

    disposeAll()

    expect(routes.some((route) => route.path === OPEN_CONFIG_ROUTE)).toBe(false)
    expect(routes).toHaveLength(0)
  })
})
