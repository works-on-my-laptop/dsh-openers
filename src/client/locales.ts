/**
 * The `dsh-openers` dictionaries. `locale/zh.json` and `locale/en.json` are
 * the single source of truth for copy: every top-level string entry is a
 * dictionary key, while `meta` is the DSH plugin display metadata and never
 * reaches the UI dictionary.
 */
import enFile from '../../locale/en.json'
import zhFile from '../../locale/zh.json'

/** The part of a locale file that is UI copy. */
function dictionaryOf(file: Record<string, unknown>): Record<string, string> {
  const dictionary: Record<string, string> = {}
  for (const [key, value] of Object.entries(file)) {
    if (key !== 'meta' && typeof value === 'string') dictionary[key] = value
  }
  return dictionary
}

/** Simplified Chinese dictionary. */
export const zh = dictionaryOf(zhFile)

/** English dictionary, key-identical to the Chinese one. */
export const en = dictionaryOf(enFile)
