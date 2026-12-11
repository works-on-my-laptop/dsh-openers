/**
 * `.desktop` entry locator (R03.7).
 *
 * A desktop entry is only an index, never a launcher: the Host starts the
 * executable the entry names and builds argv from the opener's own template, so
 * the field codes (`%f`, `%F`, `%u`, `%U`, `%i`, `%c`, `%k`, ...) in `Exec=`
 * never reach the child process. `TryExec` wins when both keys are present;
 * otherwise the first token of `Exec=` is used.
 *
 * Only a path this Host can start is a usable answer: `isLaunchable` has to be
 * able to ask whether the target exists. An absolute path is used as it stands;
 * a bare command name is looked up on `PATH` first, because stock desktop files
 * name their program that way (`Exec=nautilus --new-window %U`). A name that is
 * found nowhere, or a relative path, resolves to `null`, which the Linux adapter
 * reports as "not launchable here" instead of guessing.
 */
import { accessSync, constants, readFileSync, statSync } from 'node:fs'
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
 * Where a bare command name is looked up.
 *
 * Most desktop files on a stock Linux install name their program rather than an
 * absolute path (`Exec=nautilus --new-window %U`), so resolving those is the
 * difference between "this entry is usable" and "everything except the handful
 * of snaps is rejected". Injectable so the lookup is testable on any host.
 */
export interface CommandLookup {
  /**
   * Resolve one bare command name to an executable path.
   * @param name - command name with no path separator.
   * @returns the absolute executable path, or null when nothing is found.
   */
  findCommand(name: string): string | null
}

/**
 * Build the lookup over a list of directories, exactly as the shell would.
 * @param searchPath - directory list, normally `PATH` split on `:`.
 * @returns a lookup that answers the first executable file of that name.
 */
export function pathCommandLookup(searchPath: readonly string[]): CommandLookup {
  return {
    findCommand(name) {
      if (name === '' || name.includes('/')) return null
      for (const directory of searchPath) {
        if (directory === '') continue
        const candidate = posix.join(directory, name)
        try {
          if (!statSync(candidate).isFile()) continue
          accessSync(candidate, constants.X_OK)
          return candidate
        } catch {
          // Not in this directory, unreadable, or not executable: keep looking.
        }
      }
      return null
    },
  }
}

/**
 * Resolve the executable a `.desktop` file locates (R03.7).
 * @param content - whole `.desktop` file contents.
 * @param lookup - where a bare command name is resolved; omitted means names
 * stay unresolved.
 * @returns the absolute executable path, or null when the entry locates none.
 */
export function resolveDesktopExecutable(content: string, lookup?: CommandLookup): string | null {
  const tryExec = readDesktopEntryValue(content, TRY_EXEC_KEY)
  const exec = readDesktopEntryValue(content, EXEC_KEY)
  return resolvedToken(tryExec, lookup) ?? resolvedToken(exec, lookup)
}

/**
 * Read one key's first token as a startable path.
 * @param command - raw `TryExec` / `Exec` value, or null when absent or empty.
 * @param lookup - fallback for a bare command name.
 * @returns the absolute executable path, or null when this key locates none.
 */
function resolvedToken(command: string | null, lookup?: CommandLookup): string | null {
  if (command === null) return null
  const token = firstToken(command)
  if (token === null) return null
  if (posix.isAbsolute(token)) return token
  if (lookup === undefined) return null
  return lookup.findCommand(token)
}

/**
 * Read one desktop entry from disk and resolve its executable (R03.7).
 * @param path - `.desktop` file path.
 * @param lookup - where a bare command name is resolved.
 * @returns the absolute executable path, or null when the file cannot be read
 * or locates none.
 */
export function readDesktopExecutable(path: string, lookup?: CommandLookup): string | null {
  try {
    return resolveDesktopExecutable(readFileSync(path, 'utf8'), lookup)
  } catch {
    // Missing, unreadable, or not a regular file: the entry is simply unusable.
    return null
  }
}
