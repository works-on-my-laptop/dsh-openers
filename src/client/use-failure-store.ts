/**
 * React binding for the shared failure store. Nothing is loaded on mount: the
 * dialog stays mounted in `shell.overlay` and renders whatever failure was
 * reported, or nothing.
 */
import { useSyncExternalStore } from 'react'
import { type FailureState, getFailureState, subscribeFailureState } from './failure-store'

/**
 * Subscribe a component to the failure store.
 * @returns the current failure snapshot.
 */
export function useFailureState(): FailureState {
  return useSyncExternalStore(subscribeFailureState, getFailureState)
}
