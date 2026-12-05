/**
 * React binding for the shared client config store. The first mounted consumer
 * starts the initial load; every consumer re-renders when the store changes,
 * so a saved display mode reaches every entry point without a remount.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { type ConfigStoreState, getConfigState, loadConfig, subscribeConfigState } from './config-store'

/**
 * Subscribe a component to the shared config store and start the initial load
 * on mount. Mount-only on purpose: a store reset during plugin unload must not
 * start another request from a still-mounted consumer.
 * @returns the current store snapshot.
 */
export function useConfigState(): ConfigStoreState {
  const state = useSyncExternalStore(subscribeConfigState, getConfigState)

  useEffect(() => {
    if (getConfigState().status === 'idle') void loadConfig()
  }, [])

  return state
}
