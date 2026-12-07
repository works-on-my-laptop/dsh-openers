/**
 * Client-side entry presentation (R01.5, R01.6, R01.12). Pure and React-free so
 * the "which openers may appear here, and as what" rule is testable on its own.
 * One resolver serves all four entry points: the two button points render
 * buttons, the two context-menu points build rows, and both share the same
 * usable-opener filter and mode vocabulary.
 */
import type { DisplayMode, EntryKey, OpenerView } from '../shared/config'
import { iconTextOf, unquotePath } from '../shared/path-text'
import { iconPreviewUrl, openerIconUrl } from './api'

/** The button entry points, which render buttons beside the conversation. */
export const BUTTON_ENTRIES = ['headerButton', 'heroButton'] as const

/** One button entry point. */
export type ButtonEntryKey = (typeof BUTTON_ENTRIES)[number]

/** The context-menu entry points. */
export const MENU_ENTRIES = ['sessionHeader', 'workspaceRow'] as const

/** One context-menu entry point. */
export type MenuEntryKey = (typeof MENU_ENTRIES)[number]

/** How one button entry point's mode resolves against the openers. */
export type ButtonModePresentation =
  | { readonly kind: 'none' }
  | { readonly kind: 'flat'; readonly openers: readonly OpenerView[] }
  | { readonly kind: 'menu' }

/** How one menu entry point's mode resolves against the openers. */
export type MenuModePresentation =
  | { readonly kind: 'none' }
  | { readonly kind: 'flat'; readonly openers: readonly OpenerView[] }
  | { readonly kind: 'menu'; readonly openers: readonly OpenerView[] }

/** What one button entry point renders. */
export type ButtonEntryPresentation =
  | { readonly kind: 'none' }
  | { readonly kind: 'buttons'; readonly openers: readonly OpenerView[] }
  | { readonly kind: 'trigger' }

/** What one menu entry point contributes. */
export type MenuEntryPresentation =
  | { readonly kind: 'none' }
  | { readonly kind: 'rows'; readonly openers: readonly OpenerView[] }
  | { readonly kind: 'submenu'; readonly openers: readonly OpenerView[] }

/** What one entry point contributes, whichever family it belongs to. */
export type EntryPresentation = ButtonEntryPresentation | MenuEntryPresentation

/** The keyed `contextMenu.icon` cell every opener row dispatches (interface table). */
export const OPENERS_ICON_KEY = 'dsh-openers.opener'

/** Where one opener's icon comes from (R01.12). */
export type OpenerIconSource = { readonly kind: 'generic' } | { readonly kind: 'image'; readonly url: string }

/**
 * Whether an entry point renders buttons rather than context-menu rows.
 * @param entry - one of the four entry points.
 * @returns true for the session-header and hero button points.
 */
export function isButtonEntry(entry: EntryKey): entry is ButtonEntryKey {
  return entry === 'headerButton' || entry === 'heroButton'
}

/**
 * Whether an entry point contributes context-menu rows.
 * @param entry - one of the four entry points.
 * @returns true for the session-header and workspace-row menus.
 */
export function isMenuEntry(entry: EntryKey): entry is MenuEntryKey {
  return entry === 'sessionHeader' || entry === 'workspaceRow'
}

/**
 * The openers every entry point may show: configured, enabled, and currently available.
 * @param openers - live config view openers, in config order.
 * @returns the usable openers, in config order.
 */
export function usableOpeners(openers: readonly OpenerView[]): readonly OpenerView[] {
  return openers.filter((opener) => opener.enabled && opener.available)
}

/**
 * Resolve one button entry point's presentation for its display mode.
 * `hidden` and "nothing usable" contribute nothing; `flat` places one button
 * per usable opener; `menu` renders one localized button that opens the
 * plugin's own openers popup.
 * @param mode - the entry point's configured display mode.
 * @param openers - live config view openers.
 * @returns what the entry point renders.
 */
export function resolveButtonEntry(mode: DisplayMode, openers: readonly OpenerView[]): ButtonModePresentation {
  const usable = usableOpeners(openers)
  if (mode === 'hidden' || usable.length === 0) return { kind: 'none' }
  return mode === 'flat' ? { kind: 'flat', openers: usable } : { kind: 'menu' }
}

/**
 * Resolve one context-menu entry point for its display mode.
 * `flat` lists the usable openers directly; `menu` collects them under one
 * localized parent row; `hidden` and "nothing usable" contribute nothing, so
 * no empty parent or separator can appear (R01.5, R01.6).
 * @param mode - the entry point's configured display mode.
 * @param openers - live config view openers.
 * @returns what the menu should contribute.
 */
export function resolveMenuEntry(mode: DisplayMode, openers: readonly OpenerView[]): MenuModePresentation {
  const usable = usableOpeners(openers)
  if (mode === 'hidden' || usable.length === 0) return { kind: 'none' }
  if (mode === 'flat') return { kind: 'flat', openers: usable }
  return { kind: 'menu', openers: usable }
}

/**
 * Resolve any entry point to what it contributes.
 * @param entry - the entry point being rendered.
 * @param mode - that entry point's configured display mode.
 * @param openers - live config view openers.
 * @returns the buttons, the popup trigger, the menu rows, or nothing.
 */
export function resolveEntry(
  entry: ButtonEntryKey,
  mode: DisplayMode,
  openers: readonly OpenerView[],
): ButtonEntryPresentation
export function resolveEntry(
  entry: MenuEntryKey,
  mode: DisplayMode,
  openers: readonly OpenerView[],
): MenuEntryPresentation
export function resolveEntry(entry: EntryKey, mode: DisplayMode, openers: readonly OpenerView[]): EntryPresentation
export function resolveEntry(entry: EntryKey, mode: DisplayMode, openers: readonly OpenerView[]): EntryPresentation {
  if (isButtonEntry(entry)) {
    const resolution = resolveButtonEntry(mode, openers)
    if (resolution.kind === 'flat') return { kind: 'buttons', openers: resolution.openers }
    if (resolution.kind === 'menu') return { kind: 'trigger' }
    return resolution
  }
  const resolution = resolveMenuEntry(mode, openers)
  if (resolution.kind === 'flat') return { kind: 'rows', openers: resolution.openers }
  if (resolution.kind === 'menu') return { kind: 'submenu', openers: resolution.openers }
  return resolution
}

/**
 * Resolve one stored opener's icon source (R01.12). Every opener points at the
 * Host icon URL, which resolves the fixed chain — configured custom image, then
 * extracted exe icon, then none. The Client never decides the chain; the inline
 * generic glyph is strictly the load-error fallback.
 * @param opener - the opener whose id selects the Host icon route.
 * @param revision - the config revision being shown, which versions the URL.
 * @returns the Host image URL.
 */
export function openerIconSource(opener: Pick<OpenerView, 'id'>, revision: number): OpenerIconSource {
  return { kind: 'image', url: openerIconUrl(opener.id, revision) }
}

/**
 * Decide the add/edit form's icon preview source (R01.12). A blank exe cannot
 * preview anything, so the generic glyph shows immediately; otherwise the
 * preview goes through the Host chain, which falls back to the exe icon when
 * the entered custom icon is absent or invalid.
 * @param values - the `exe` and `icon` text currently in the form, quoted or not.
 * @returns the generic glyph, or the Host preview URL.
 */
export function openerPreviewIconSource(values: { readonly exe: string; readonly icon: string }): OpenerIconSource {
  const exe = unquotePath(values.exe)
  if (exe === '') return { kind: 'generic' }
  return { kind: 'image', url: iconPreviewUrl(exe, iconTextOf(values.icon)) }
}

/**
 * The `contextMenu.icon` metadata for one opener row. Every row names the keyed
 * cell and carries the Host image URL, whether or not a custom icon is
 * configured; the cell falls back to the inline glyph when the image fails.
 * @param opener - the opener whose row carries this icon.
 * @param revision - the config revision being shown, which versions the URL.
 * @returns the keyed icon metadata.
 */
export function openerIconMeta(opener: Pick<OpenerView, 'id'>, revision: number): DshClient.ContextMenuIcon {
  return { key: OPENERS_ICON_KEY, src: openerIconUrl(opener.id, revision) }
}
