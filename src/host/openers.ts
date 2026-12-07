/**
 * Opener draft validation and id generation (R01.4, R01.10). These functions
 * are pure except for the platform path seam they are handed, and they are
 * called from inside the repository's serialized mutation section, so a name
 * check or slug collision sees the document that is about to be replaced.
 *
 * Every rejection names one field and one machine-stable reason; the Client
 * translates the pair and never parses the Host message.
 */
import { extname } from 'node:path'
import type { Opener } from '../shared/config'
import { ICON_EXTENSIONS, type OpenerField, type OpenerFieldError, type OpenerReason } from '../shared/opener-fields'
import type { Platform } from './platform'

/** One opener as the Client submitted it; every field is untrusted. */
export interface OpenerDraft {
  readonly name: unknown
  readonly exe: unknown
  readonly args: unknown
  readonly icon: unknown
  readonly enabled: unknown
}

/** A validated opener without its id, which is generated or preserved. */
export interface ValidatedOpener {
  readonly name: string
  readonly exe: string
  readonly args: readonly string[]
  readonly icon: string | null
  readonly enabled: boolean
}

/** A rejected draft, shaped like the other repository domain rejections. */
export interface OpenerRejection {
  readonly ok: false
  readonly code: 'invalid-opener'
  readonly message: string
  readonly details: OpenerFieldError
}

/** The result of validating one draft. */
export type OpenerValidation = { readonly ok: true; readonly opener: ValidatedOpener } | OpenerRejection

/** What validation needs: the other openers and the platform path seam. */
export interface OpenerValidationOptions {
  /** Every opener currently stored, including the one being edited. */
  readonly openers: readonly Opener[]
  /** The id being edited; its own name never counts as a duplicate. */
  readonly editingId?: string
  /** Platform path checks (R01.10). */
  readonly platform: Pick<Platform, 'isAbsolute' | 'isFile'>
}

/**
 * Build one structured validation rejection.
 * @param field - the field the form should mark.
 * @param reason - the machine-stable reason the Client localizes.
 * @returns the rejection.
 */
function reject(field: OpenerField, reason: OpenerReason): OpenerRejection {
  return {
    ok: false,
    code: 'invalid-opener',
    message: `the opener "${field}" field is invalid (${reason})`,
    details: { field, reason },
  }
}

/**
 * Strip one matching pair of quotes wrapping a path, and the whitespace around
 * it (R01.10). Explorer's "copy as path" and most shells hand a user a quoted
 * path; storing the quotes would make every later absolute-path check fail.
 * Only a pair that opens and closes with the same quote character is removed,
 * so a value carrying a one-sided quote is left alone.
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
 * Validate every field of one opener draft (R01.10). Validation stops at the
 * first failure, so the form highlights one field at a time; nothing is
 * normalized away except surrounding whitespace, one matching pair of quotes
 * around a path, and a blank icon.
 * @param draft - the untrusted fields from the request body.
 * @param options - the other openers and platform path checks.
 * @returns the normalized opener, or the field and reason to show.
 */
export function validateOpenerDraft(draft: OpenerDraft, options: OpenerValidationOptions): OpenerValidation {
  if (typeof draft.name !== 'string') return reject('name', 'not-string')
  const name = draft.name.trim()
  if (name === '') return reject('name', 'empty')
  const editingId = options.editingId
  const comparableName = name.toLowerCase()
  const duplicate = options.openers.some(
    (opener) => opener.id !== editingId && opener.name.trim().toLowerCase() === comparableName,
  )
  if (duplicate) return reject('name', 'duplicate')

  if (typeof draft.exe !== 'string') return reject('exe', 'not-string')
  const exe = unquotePath(draft.exe)
  if (exe === '') return reject('exe', 'empty')
  if (!options.platform.isAbsolute(exe)) return reject('exe', 'not-absolute')
  if (!options.platform.isFile(exe)) return reject('exe', 'not-found')

  if (!Array.isArray(draft.args)) return reject('args', 'not-string')
  if (draft.args.some((argument) => typeof argument !== 'string')) return reject('args', 'not-string')
  const args = draft.args.map((argument) => argument as string)

  let icon: string | null = null
  if (draft.icon !== null) {
    if (typeof draft.icon !== 'string') return reject('icon', 'not-string')
    const iconPath = unquotePath(draft.icon)
    if (iconPath !== '') {
      if (!options.platform.isAbsolute(iconPath)) return reject('icon', 'not-absolute')
      if (!isImageExtension(iconPath)) return reject('icon', 'unsupported-extension')
      if (!options.platform.isFile(iconPath)) return reject('icon', 'not-found')
      icon = iconPath
    }
  }

  if (typeof draft.enabled !== 'boolean') return reject('enabled', 'not-boolean')

  return { ok: true, opener: { name, exe, args, icon, enabled: draft.enabled } }
}

/**
 * Whether a path carries one of the accepted image extensions.
 * @param path - the icon path.
 * @returns whether the lower-cased extension is supported.
 */
export function isImageExtension(path: string): boolean {
  const extension = extname(path).slice(1).toLowerCase()
  return (ICON_EXTENSIONS as readonly string[]).includes(extension)
}

/**
 * Turn a name into the stable ASCII slug opener ids are built from (R01.4).
 * Non-alphanumeric runs collapse to one dash; a name with no ASCII letters or
 * digits falls back to `opener`.
 * @param name - the opener's display name.
 * @returns the slug.
 */
export function openerSlug(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')
    .replace(/^-+|-+$/gu, '')
  return slug === '' ? 'opener' : slug
}

/**
 * Generate an opener id that no stored opener uses: the name's slug, then a
 * `-2`, `-3`, … suffix on collision (R01.4).
 * @param name - the opener's display name.
 * @param existingIds - every id currently stored.
 * @returns an unused id.
 */
export function generateOpenerId(name: string, existingIds: Iterable<string>): string {
  const taken = new Set(existingIds)
  const base = openerSlug(name)
  if (!taken.has(base)) return base
  let suffix = 2
  while (taken.has(`${base}-${suffix}`)) suffix += 1
  return `${base}-${suffix}`
}
