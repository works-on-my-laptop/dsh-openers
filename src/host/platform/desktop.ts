/**
 * `.desktop` entry locator (R03.7).
 *
 * A desktop entry is only an index, never a launcher: the Host starts the
 * executable the entry names and builds argv from the opener's own template, so
 * the field codes (`%f`, `%F`, `%u`, `%U`, `%i`, `%c`, `%k`, ...) in `Exec=`
 * never reach the child process. `TryExec` wins when both keys are present;
 * otherwise the first token of `Exec=` is used.
 *
 * Only an absolute path is a usable answer: `isLaunchable` has to be able to ask
 * whether the target exists, and this locator never searches `PATH`. A bare
 * command name or a relative path therefore resolves to `null`, which the Linux
 * adapter reports as "not launchable here" instead of guessing.
 */
import { readFileSync } from 'node:fs'
import { posix } from 'node:path'
import { readDesktopEntryValue } from './desktop-entry'

/** The suffix that marks a freedesktop desktop entry (R03.7). */
export const DESKTOP_ENTRY_SUFFIX = '.desktop'

/** The preferred key: an executable path that doubles as an installed check. */
const TRY_EXEC_KEY = 'TryExec'

/** The fallback key: a full command line whose first token names the executable. */
const EXEC_KEY = 'Exec'

/**
 * Read the first command token and drop one pair of quotes around it.
 * @param value - unescaped command line.
 * @returns the token without its surrounding quotes, or null for an empty line.
 */
function firstToken(value: string): string | null {
  const text = value.trim()
  if (text === '') return null
  const quote = text.charAt(0)
  if (quote === '"' || quote === "'") {
    const close = text.indexOf(quote, 1)
    const token = close === -1 ? text.slice(1) : text.slice(1, close)
    return token === '' ? null : token
  }
  const end = text.search(/\s/u)
  const token = end === -1 ? text : text.slice(0, end)
  return token === '' ? null : token
}

/**
 * Resolve the executable a `.desktop` file locates (R03.7).
 *
 * `TryExec` is tried first, then the first token of `Exec=`, with one pair of
 * surrounding quotes removed. A candidate that is not an absolute path is not an
 * answer — this locator never searches `PATH` — so a `TryExec` carrying a bare
 * command name falls through to `Exec` instead of disqualifying the whole entry.
 * Nothing after the first token, field codes included, is ever read, because argv
 * always comes from the opener's own template.
 * @param content - whole `.desktop` file contents.
 * @returns the absolute executable path, or null when the entry locates none.
 */
export function resolveDesktopExecutable(content: string): string | null {
  const tryExec = readDesktopEntryValue(content, TRY_EXEC_KEY)
  const exec = readDesktopEntryValue(content, EXEC_KEY)
  return absoluteToken(tryExec) ?? absoluteToken(exec)
}

/**
 * Read one key's first token when it is an absolute path.
 * @param command - raw `TryExec` / `Exec` value, or null when absent or empty.
 * @returns the absolute executable path, or null when this key locates none.
 */
function absoluteToken(command: string | null): string | null {
  if (command === null) return null
  const token = firstToken(command)
  if (token === null || !posix.isAbsolute(token)) return null
  return token
}

/**
 * Read one desktop entry from disk and resolve its executable (R03.7).
 * @param path - `.desktop` file path.
 * @returns the absolute executable path, or null when the file cannot be read
 * or locates none.
 */
export function readDesktopExecutable(path: string): string | null {
  try {
    return resolveDesktopExecutable(readFileSync(path, 'utf8'))
  } catch {
    // Missing, unreadable, or not a regular file: the entry is simply unusable.
    return null
  }
}
