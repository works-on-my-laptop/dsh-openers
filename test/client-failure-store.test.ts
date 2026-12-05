import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  dismissFailure,
  getFailureState,
  reportFailure,
  resetFailureStore,
  retryFailure,
  subscribeFailureState,
} from '../src/client/failure-store'

const LAUNCH = { code: 'launch-failed', message: 'spawn ENOENT' }
const OTHER = { code: 'path-not-found', message: 'directory does not exist' }
const TARGET = { openerName: 'VS Code', directory: 'C:\\work\\project' }

afterEach(() => {
  resetFailureStore()
})

describe('failure dialog state (R01.14)', () => {
  it('starts with no failure and stays silent on success', () => {
    expect(getFailureState()).toEqual({})
  })

  it('reports one failure and notifies subscribers', () => {
    const notifications: number[] = []
    subscribeFailureState(() => notifications.push(1))

    reportFailure(LAUNCH, TARGET)

    expect(getFailureState().current).toMatchObject({
      failure: LAUNCH,
      facts: TARGET,
    })
    expect(notifications).toHaveLength(1)
  })

  it('replaces the first failure with a second distinct one', () => {
    reportFailure(LAUNCH, TARGET)

    reportFailure(OTHER, TARGET)

    expect(getFailureState().current?.failure).toEqual(OTHER)
  })

  it('dismisses without re-opening the same failure', () => {
    reportFailure(LAUNCH, TARGET)
    dismissFailure()

    expect(getFailureState().current).toBeUndefined()

    reportFailure(LAUNCH, TARGET)

    expect(getFailureState().current).toBeUndefined()
  })

  it('shows a different failure again after the previous one was dismissed', () => {
    reportFailure(LAUNCH, TARGET)
    dismissFailure()

    reportFailure({ ...LAUNCH, message: 'spawn EACCES' }, TARGET)

    expect(getFailureState().current?.failure.message).toBe('spawn EACCES')
  })

  it('stops treating an old failure as dismissed after a new report', () => {
    reportFailure(LAUNCH, TARGET)
    dismissFailure()
    reportFailure(OTHER, TARGET)
    dismissFailure()

    reportFailure(LAUNCH, TARGET)

    expect(getFailureState().current?.failure).toEqual(LAUNCH)
  })

  it('re-invokes the captured retry action once', async () => {
    const retry = vi.fn(async () => {})
    reportFailure(LAUNCH, { ...TARGET, retry })

    await retryFailure()

    expect(retry).toHaveBeenCalledTimes(1)
  })

  it('closes the dialog when a retry succeeds without reporting again', async () => {
    reportFailure(LAUNCH, { ...TARGET, retry: async () => {} })

    await retryFailure()

    expect(getFailureState().current).toBeUndefined()
  })

  it('keeps the dialog open when the retried action fails again', async () => {
    const retry = async (): Promise<void> => {
      reportFailure({ ...LAUNCH, message: 'spawn EACCES' }, { ...TARGET, retry })
    }
    reportFailure(LAUNCH, { ...TARGET, retry })

    await retryFailure()

    expect(getFailureState().current?.failure.message).toBe('spawn EACCES')
  })

  it('does nothing when the reported failure has no retry', async () => {
    reportFailure(LAUNCH, TARGET)

    await expect(retryFailure()).resolves.toBeUndefined()
    expect(getFailureState().current?.failure).toEqual(LAUNCH)
  })

  it('resets the failure and the dismissed signature when the plugin unloads', () => {
    reportFailure(LAUNCH, TARGET)
    dismissFailure()
    reportFailure(LAUNCH, TARGET)

    resetFailureStore()
    reportFailure(LAUNCH, TARGET)

    expect(getFailureState().current?.failure).toEqual(LAUNCH)
  })
})
