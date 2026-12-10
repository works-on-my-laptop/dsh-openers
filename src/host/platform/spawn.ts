/**
 * The one child-process step every platform launch shares (R01.13, R03.8): start
 * the process, settle once Node reports it exists, and unref it so the Host is
 * not held open and the child is not waited for. Each platform supplies its own
 * command and options; nothing here decides what to start.
 */
import type { ProcessOptions, SpawnFn } from './types'

/** The child-process surface the launcher needs; `spawn`'s real return satisfies it. */
export interface LaunchedProcess {
  once(event: 'spawn', listener: () => void): unknown
  once(event: 'exit', listener: (code: number | null) => void): unknown
  once(event: 'error', listener: (error: Error) => void): unknown
  unref(): void
}

/**
 * Start one child process and settle when Node reports it exists. The process is
 * unref'd on `spawn`, so the caller does not wait for it to finish.
 * @param spawnImpl - spawn seam; tests supply a fake.
 * @param command - executable to start.
 * @param argv - argument array.
 * @param options - child options, already filtered.
 * @returns resolves after `spawn`, rejects on the process error event.
 */
export function startProcess(
  spawnImpl: SpawnFn,
  command: string,
  argv: readonly string[],
  options: ProcessOptions,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    const child = spawnImpl(command, [...argv], options) as LaunchedProcess
    child.once('spawn', () => {
      if (settled) return
      settled = true
      child.unref()
      resolve()
    })
    child.once('error', (error) => {
      if (settled) return
      settled = true
      reject(error)
    })
  })
}
