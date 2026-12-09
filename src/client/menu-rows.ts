/**
 * Context-menu rows for the opener entry points (R01.5, R01.6, R01.12). One
 * row builder serves the session-header menu, the workspace-row menu, and the
 * plugin's own openers popup, so an opener looks the same everywhere: its name,
 * its keyed icon, and a launch against the captured directory.
 *
 * A failed launch is reported to the shared failure store; the dialog is the
 * only failure surface, and the menu closes either way. When the config read
 * itself failed, the menu contributes one read-only localized config-error row
 * instead of any opener (R01.15).
 */
import type { ConfigView, OpenerView } from '../shared/config'
import type { ConfigStoreState } from './config-store'
import { launchOpener } from './launch'
import {
  type EntryPresentation,
  type MenuEntryKey,
  OPENERS_ICON_KEY,
  openerIconMeta,
  resolveEntry,
  usableOpeners,
} from './openers'

/** The parent row collecting the openers in a `menu`-mode context entry (R01.5). */
export const OPEN_WITH_PARENT_ID = 'dsh-openers.openWith'

/** The one read-only row a menu contributes when the config read failed (R01.15). */
export const CONFIG_ERROR_ROW_ID = 'dsh-openers.config-error'

/**
 * Build one context-menu row for an opener.
 * @param opener - the opener the row launches.
 * @param directory - absolute workspace directory captured with the menu.
 * @param revision - the config revision being shown, which versions the icon URL.
 * @returns the row, including its keyed icon.
 */
export function openerRow(opener: OpenerView, directory: string, revision: number): DshClient.ContextMenuAction {
  return {
    id: `dsh-openers.${opener.id}`,
    label: opener.name,
    icon: openerIconMeta(opener, revision),
    run: () => launchOpener(opener, directory),
  }
}

/**
 * Build the rows for a list of openers, in the order given.
 * @param openers - openers to list, already filtered when the caller needs that.
 * @param directory - absolute workspace directory captured with the menu.
 * @param revision - the config revision being shown, which versions the icon URL.
 * @returns one row per opener.
 */
export function openerRows(
  openers: readonly OpenerView[],
  directory: string,
  revision: number,
): readonly DshClient.ContextMenuAction[] {
  return openers.map((opener) => openerRow(opener, directory, revision))
}

/**
 * Turn one resolved menu presentation into rows: the openers directly in flat
 * mode, one localized parent holding them in menu mode, nothing otherwise.
 * @param presentation - what the context entry contributes.
 * @param directory - absolute workspace directory captured with the menu.
 * @param revision - the config revision being shown, which versions the icon URL.
 * @param t - translation function bound to the current locale.
 * @returns the rows to contribute.
 */
export function menuEntryActions(
  presentation: EntryPresentation,
  directory: string,
  revision: number,
  t: DshClient.Translate,
): readonly DshClient.ContextMenuAction[] {
  if (presentation.kind === 'rows') return openerRows(presentation.openers, directory, revision)
  if (presentation.kind !== 'submenu') return []
  return [
    {
      id: OPEN_WITH_PARENT_ID,
      label: t('menu.openWith'),
      // No `src`: the keyed cell renders the inline glyph in currentColor (R02.10).
      icon: { key: OPENERS_ICON_KEY },
      children: openerRows(presentation.openers, directory, revision),
    },
  ]
}

/**
 * Resolve one context-menu entry point for the captured target.
 * @param view - the live config view, or undefined before the first load.
 * @param entry - the entry point whose mode applies.
 * @param directory - the target's workspace directory, when it has one.
 * @param t - translation function bound to the current locale.
 * @returns the rows to contribute, or none when the target has no directory.
 */
export function entryMenuActions(
  view: ConfigView | undefined,
  entry: MenuEntryKey,
  directory: string | undefined,
  t: DshClient.Translate,
): readonly DshClient.ContextMenuAction[] {
  if (view === undefined || directory === undefined || directory === '') return []
  return menuEntryActions(resolveEntry(entry, view.entries[entry], view.openers), directory, view.revision, t)
}

/**
 * The rows of the plugin's own openers popup: every usable opener, flat,
 * whichever button entry opened it.
 * @param view - the live config view, or undefined before the first load.
 * @param directory - the workspace directory the popup was opened for.
 * @returns the popup rows.
 */
export function popupActions(view: ConfigView | undefined, directory: string): readonly DshClient.ContextMenuAction[] {
  if (view === undefined || directory === '') return []
  return openerRows(usableOpeners(view.openers), directory, view.revision)
}

/**
 * The one read-only row explaining that the config file could not be read
 * (R01.15). It is never accompanied by opener rows.
 * @param t - translation function bound to the current locale.
 * @param run - explain the failure, and open Settings when the API allows it.
 * @returns the single config-error row.
 */
export function configErrorRows(t: DshClient.Translate, run: () => void): readonly DshClient.ContextMenuAction[] {
  return [{ id: CONFIG_ERROR_ROW_ID, label: t('menu.configError'), run }]
}

/**
 * Resolve one context-menu entry point from the shared store (R01.15): openers
 * while the view is loaded, one config-error row while the read failed, and
 * nothing when the target has no directory.
 * @param state - the shared config store snapshot.
 * @param entry - the entry point whose mode applies.
 * @param directory - the target's workspace directory, when it has one.
 * @param t - translation function bound to the current locale.
 * @param explainConfigError - explains the read failure when the row is selected.
 * @returns the rows to contribute.
 */
export function menuActionsForState(
  state: ConfigStoreState,
  entry: MenuEntryKey,
  directory: string | undefined,
  t: DshClient.Translate,
  explainConfigError: () => void,
): readonly DshClient.ContextMenuAction[] {
  if (directory === undefined || directory === '') return []
  if (state.error !== undefined) return configErrorRows(t, explainConfigError)
  return entryMenuActions(state.view, entry, directory, t)
}

/**
 * Resolve the plugin's own openers popup from the shared store. An invalid
 * config contributes the same single config-error row; the popup never lists
 * openers read from an invalid document (R01.15).
 * @param state - the shared config store snapshot.
 * @param directory - the workspace directory the popup was opened for.
 * @param t - translation function bound to the current locale.
 * @param explainConfigError - explains the read failure when the row is selected.
 * @returns the popup rows.
 */
export function popupActionsForState(
  state: ConfigStoreState,
  directory: string,
  t: DshClient.Translate,
  explainConfigError: () => void,
): readonly DshClient.ContextMenuAction[] {
  if (directory === '') return []
  if (state.error !== undefined) return configErrorRows(t, explainConfigError)
  return popupActions(state.view, directory)
}
