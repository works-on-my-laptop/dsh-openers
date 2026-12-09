/**
 * The two button entry points — the session-header action and the hero option
 * row (R01.5, R01.6). Both render through the same pure presentation, so their
 * mode rules cannot drift: `hidden` contributes nothing, `flat` places one
 * button per enabled and available opener, and `menu` places one localized
 * button that opens the plugin's own openers popup.
 *
 * The component subscribes to the shared config store, so saving a mode in
 * Settings (or reloading the config) changes the entry immediately, without a
 * remount, and both entries update together.
 */
import type { ReactNode } from 'react'
import { launchOpener } from './launch'
import { GenericOpenerGlyph, OpenerIcon } from './opener-icon'
import { type ButtonEntryKey, openerIconSource, resolveEntry } from './openers'
import { useConfigState } from './use-config-store'

/** The injected menu opener the slot registration supplies. */
export interface EntryButtonsInjected {
  /** Which of the two button entries this registration renders. */
  readonly entry: ButtonEntryKey
  /**
   * Open the plugin's openers popup at a viewport point.
   * @param path - absolute workspace directory the openers should receive.
   * @param point - viewport position of the triggering button.
   */
  readonly openMenu: (path: string, point: { x: number; y: number }) => void
}

/** Props of one button entry: standard session props plus the injected values. */
export type EntryButtonsProps = DshClient.SessionSlotComponentProps & EntryButtonsInjected

/**
 * Render one button entry for the configured display mode.
 * @param props - session-scoped slot props plus the entry name and popup opener.
 * @returns the buttons, the menu button, or null when the entry contributes nothing.
 */
export function EntryButtons(props: EntryButtonsProps): ReactNode {
  const { entry, sessionId, useSessions, t, openMenu } = props
  const directory = useSessions((sessions) => sessions.byId[sessionId]?.cwd)
  const state = useConfigState()

  const view = state.view
  if (directory === undefined || directory === '' || view === undefined) return null
  const presentation = resolveEntry(entry, view.entries[entry], view.openers)
  if (presentation.kind === 'none') return null

  if (presentation.kind === 'trigger') {
    return (
      <button
        type="button"
        className="dsh-openers-trigger"
        title={t('header.openTitle')}
        onClick={(event) => {
          event.preventDefault()
          event.stopPropagation()
          const rect = event.currentTarget.getBoundingClientRect()
          openMenu(directory, { x: rect.left, y: rect.bottom })
        }}
      >
        <span className="dsh-openers-trigger-icon">
          <GenericOpenerGlyph />
        </span>
        {t('header.open')}
      </button>
    )
  }

  return (
    <>
      {presentation.openers.map((opener) => (
        <button
          key={opener.id}
          type="button"
          className="dsh-openers-trigger"
          title={t('header.openWith', { name: opener.name })}
          onClick={(event) => {
            event.preventDefault()
            event.stopPropagation()
            void launchOpener(opener, directory)
          }}
        >
          <span className="dsh-openers-trigger-icon">
            <OpenerIcon source={openerIconSource(opener, view.revision)} />
          </span>
          {opener.name}
        </button>
      ))}
    </>
  )
}
