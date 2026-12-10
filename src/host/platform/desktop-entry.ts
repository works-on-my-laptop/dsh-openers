/**
 * The `.desktop` file parser shared by the executable locator (R03.7) and the
 * icon lookup (R03.10).
 *
 * Only the `[Desktop Entry]` group is read: action groups carry their own
 * `Exec=` and `Icon=`, which belong to one menu action rather than to the
 * application. The first occurrence of a key inside that group wins, matching
 * the freedesktop lookup rules. Values go through the format's general string
 * escapes before use.
 */

/** The one group the launch and icon keys live in; action groups carry their own keys. */
const DESKTOP_ENTRY_GROUP = 'Desktop Entry'

/** The general string escapes of the desktop entry format, applied before use. */
const VALUE_ESCAPES: Readonly<Record<string, string>> = {
  s: ' ',
  n: '\n',
  t: '\t',
  r: '\r',
  '\\': '\\',
}

/**
 * Apply the format's general string escapes to one value.
 * @param value - raw value after `=`, already trimmed.
 * @returns the unescaped value; an unknown escape keeps its backslash.
 */
function unescapeValue(value: string): string {
  return value.replace(/\\(.)/gu, (match, escaped: string) => VALUE_ESCAPES[escaped] ?? match)
}

/**
 * Read one key from the `[Desktop Entry]` group only, the first occurrence
 * winning. Everything in another group is ignored. An absent key and an empty
 * value both answer null, because neither names anything usable.
 * @param content - whole desktop file contents.
 * @param key - the exact key name, such as `Exec` or `Icon`.
 * @returns the unescaped value, or null when the group carries no usable value.
 */
export function readDesktopEntryValue(content: string, key: string): string | null {
  let group = ''
  for (const rawLine of content.split(/\r?\n/u)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    if (line.startsWith('[')) {
      const close = line.indexOf(']')
      group = close > 0 ? line.slice(1, close).trim() : ''
      continue
    }
    if (group !== DESKTOP_ENTRY_GROUP) continue
    const separator = line.indexOf('=')
    if (separator <= 0) continue
    if (line.slice(0, separator).trim() !== key) continue
    const value = unescapeValue(line.slice(separator + 1).trim())
    return value === '' ? null : value
  }
  return null
}
