import { afterEach, describe, expect, it, vi } from 'vitest'
import { getFailureState, resetFailureStore } from '../src/client/failure-store'
import { openConfigAction } from '../src/client/launch'

function jsonResponse(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  })
}

afterEach(() => {
  resetFailureStore()
  vi.unstubAllGlobals()
})

describe('opening the config folder from the Client (R01.24, R02.7)', () => {
  it('stays silent when the Host opens it', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ opened: true }, 200)),
    )

    await openConfigAction()

    expect(getFailureState().current).toBeUndefined()
  })

  it('reports a refused open through the failure dialog with a retry', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              code: 'open-config-failed',
              message: 'could not open the opener config folder',
              details: { reason: 'no association for .json' },
            }),
            { status: 502, headers: { 'content-type': 'application/json' } },
          ),
      ),
    )

    await openConfigAction()

    const current = getFailureState().current
    expect(current?.failure).toMatchObject({
      code: 'open-config-failed',
      message: 'could not open the opener config folder',
    })
    expect(current?.failure.details).toEqual({ reason: 'no association for .json' })
    expect(typeof current?.facts.retry).toBe('function')
  })

  it('reports a missing config folder as its own Host code', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({ code: 'config-not-found', message: 'the opener config folder does not exist' }, 404),
      ),
    )

    await openConfigAction()

    expect(getFailureState().current?.failure.code).toBe('config-not-found')
  })
})
