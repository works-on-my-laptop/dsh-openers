/**
 * Path text shared by both halves (R01.10). A path can arrive wrapped in quotes
 * from Explorer's "copy as path", a shell, or the config file itself; the Client
 * normalizes what it sends, the Host normalizes what it accepts, and the
 * repository normalizes what it reads, so the rule lives in one place instead of
 * three that can drift.
 */

/**
 * Strip one matching pair of quotes wrapping a path, and the whitespace around
 * it (R01.10). Only a pair that opens and closes with the same quote character
 * is removed, so a value carrying a one-sided quote is left alone.
 * @param value - the path as the user typed or pasted it.
 * @returns the path without surrounding whitespace or one matching quote pair.
 */
export function unquotePath(value: string): string {
  const trimmed = value.trim()
  if (trimmed.length < 2) return trimmed
  const quote = trimmed[0]
  if (quote !== '"' && quote !== "'") return trimmed
  if (trimmed[trimmed.length - 1] !== quote) return trimmed
  return trimmed.slice(1, -1).trim()
}

/**
 * Normalize the icon field, which is either absent or a path (R01.10).
 * @param value - the icon path as entered, stored, or read, or null when none.
 * @returns the path without quotes, or null when the field carries no path.
 */
export function iconTextOf(value: string | null): string | null {
  if (value === null) return null
  const text = unquotePath(value)
  return text === '' ? null : text
}
