/**
 * The Openers settings page (R01.7, R01.8, R01.24): one page with three
 * sections — Openers, Entry points, and Config.
 *
 * The page adds, edits, and deletes openers through dialogs (R01.9), reorders
 * rows and toggles their enabled flag (R01.8), and writes the four entry
 * display modes. Every visible string comes from the `dsh-openers` locale
 * namespace, and the page reads the shared config store, so the entry points
 * update as soon as a write succeeds.
 */
import { type ReactNode, useEffect, useState } from 'react'
import { type ConfigView, DISPLAY_MODES, ENTRY_KEYS, type Entries, type OpenerView } from '../shared/config'
import { configErrorNotice } from './config-error'
import {
  type ConfigStoreError,
  type ConfigStoreState,
  loadConfig,
  reorder,
  saveEntries,
  setEnabled,
} from './config-store'
import { openConfigAction } from './launch'
import { DeleteOpenerDialog, OpenerFormDialog } from './opener-dialog'
import { OpenerIcon } from './opener-icon'
import { openerIconSource } from './openers'
import { movedIds } from './order'
import { useConfigState } from './use-config-store'

/** Feedback for the copy-path button. */
type CopyStatus = 'idle' | 'copied' | 'failed'

/** Rendered size of one opener's icon in the settings list (R01.8, R01.12). */
const SETTINGS_ICON_SIZE = 32

/** The four inline row actions (R02.2), drawn with the design preview's paths. */
const ROW_ACTION_ICONS = {
  moveUp: { path: 'M8 12.5v-9M4.5 7 8 3.5 11.5 7', strokeWidth: 1.6 },
  moveDown: { path: 'M8 3.5v9M4.5 9 8 12.5 11.5 9', strokeWidth: 1.6 },
  edit: { path: 'M10.8 2.9 13.1 5.2 5.6 12.7 2.6 13.4 3.3 10.4z', strokeWidth: 1.5 },
  delete: { path: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.6 4.5l.6 8.5h5.6l.6-8.5', strokeWidth: 1.5 },
} as const

/** One inline row action. */
type RowAction = keyof typeof ROW_ACTION_ICONS

/**
 * The two entry groups, each headed by the sentence explaining its three modes
 * (R02.5). Membership comes from `ENTRY_KEYS`, so a new entry point cannot be
 * added to the config and silently miss this page.
 */
const ENTRY_GROUPS = [
  { heading: 'entries.group.buttons', keys: ENTRY_KEYS.slice(0, 2) },
  { heading: 'entries.group.menus', keys: ENTRY_KEYS.slice(2) },
] as const

/**
 * Draw one inline row action icon (R02.2); the button around it supplies the color.
 * @param props - which action to draw.
 * @returns the 14px stroke icon.
 */
function RowActionIcon({ action }: { readonly action: RowAction }): ReactNode {
  const icon = ROW_ACTION_ICONS[action]
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={icon.strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={icon.path} />
    </svg>
  )
}

/** Which opener dialog is open, if any. */
type OpenerDialog =
  | { readonly kind: 'form'; readonly opener?: OpenerView }
  | { readonly kind: 'delete'; readonly opener: OpenerView }

/**
 * Render the settings page.
 * @param props - slot props; `t` is synthesized from the registered namespace.
 * @returns the three-section settings page.
 */
export function SettingsSection({ t }: DshClient.SlotComponentProps): ReactNode {
  const state = useConfigState()
  const [copyStatus, setCopyStatus] = useState<CopyStatus>('idle')
  const view = state.view
  const configPath = view?.configPath ?? state.error?.configPath ?? ''

  useEffect(() => {
    if (copyStatus === 'idle') return
    const timer = setTimeout(() => setCopyStatus('idle'), 2000)
    return () => clearTimeout(timer)
  }, [copyStatus])

  const copyPath = async (path: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(path)
      setCopyStatus('copied')
    } catch {
      setCopyStatus('failed')
    }
  }

  return (
    <section className="dsh-openers-settings">
      <p className="dsh-openers-description">{t('section.description')}</p>
      {view === undefined ? null : <OpenersBlock state={state} view={view} t={t} />}
      {view === undefined ? null : <EntriesBlock state={state} view={view} t={t} />}
      <ConfigBlock
        state={state}
        configPath={configPath}
        copyStatus={copyStatus}
        onCopy={(path) => {
          void copyPath(path)
        }}
        t={t}
      />
    </section>
  )
}

/**
 * The opener list with its add action, per-row reorder, enabled toggle, edit,
 * and delete actions, and the empty state that keeps the add action in the
 * section head only (R01.8, R01.23, R02.2, R02.4). Up is disabled on the first
 * row and Down on the last; both persist immediately, and the enabled switch
 * persists immediately too. Disabled openers stay in this list but disappear
 * from every entry point. Each row shows the icon chain through the Host URL; a
 * 404 or a failed load leaves the inline generic glyph (R01.12). The icon URL
 * carries the view's revision, so an edited icon is fetched again instead of
 * staying stale.
 * @param props - store state, live view, and translation function.
 * @returns the Openers section and its dialogs.
 */
function OpenersBlock({
  state,
  view,
  t,
}: {
  readonly state: ConfigStoreState
  readonly view: ConfigView
  readonly t: DshClient.Translate
}): ReactNode {
  const [dialog, setDialog] = useState<OpenerDialog | undefined>(undefined)
  const saving = state.saving === true
  const ids = view.openers.map((opener) => opener.id)
  const lastIndex = view.openers.length - 1

  const move = (index: number, delta: number): void => {
    const next = movedIds(ids, index, delta)
    if (next === undefined) return
    void reorder(next)
  }

  return (
    <section className="dsh-openers-block">
      <div className="dsh-openers-block-head">
        <h3 className="dsh-openers-heading">{t('openers.title')}</h3>
        <button type="button" className="dsh-openers-action" onClick={() => setDialog({ kind: 'form' })}>
          {t('openers.add')}
        </button>
      </div>
      {view.openers.length === 0 ? (
        <div className="dsh-openers-empty">
          <p>{t('openers.empty')}</p>
        </div>
      ) : (
        <ul className="dsh-openers-openers">
          {view.openers.map((opener, index) => (
            <li className="dsh-openers-opener" key={opener.id}>
              <span className="dsh-openers-opener-icon" aria-hidden="true">
                <OpenerIcon source={openerIconSource(opener, view.revision)} size={SETTINGS_ICON_SIZE} />
              </span>
              <span className="dsh-openers-opener-info">
                <span className="dsh-openers-opener-name">{opener.name}</span>
                <span className="dsh-openers-opener-exe" title={opener.exe}>
                  {opener.exe}
                </span>
                {opener.available ? null : <span className="dsh-openers-warn">{t('openers.unavailable')}</span>}
              </span>
              <span className="dsh-openers-opener-actions">
                <button
                  type="button"
                  role="switch"
                  aria-checked={opener.enabled}
                  aria-label={t('openers.toggle', { name: opener.name })}
                  className="dsh-openers-switch"
                  disabled={saving}
                  onClick={() => {
                    void setEnabled(opener.id, !opener.enabled)
                  }}
                />
                <button
                  type="button"
                  className="dsh-openers-rowaction"
                  title={t('openers.moveUpLabel', { name: opener.name })}
                  aria-label={t('openers.moveUpLabel', { name: opener.name })}
                  disabled={saving || index === 0}
                  onClick={() => move(index, -1)}
                >
                  <RowActionIcon action="moveUp" />
                </button>
                <button
                  type="button"
                  className="dsh-openers-rowaction"
                  title={t('openers.moveDownLabel', { name: opener.name })}
                  aria-label={t('openers.moveDownLabel', { name: opener.name })}
                  disabled={saving || index === lastIndex}
                  onClick={() => move(index, 1)}
                >
                  <RowActionIcon action="moveDown" />
                </button>
                <button
                  type="button"
                  className="dsh-openers-rowaction"
                  title={t('openers.editLabel', { name: opener.name })}
                  aria-label={t('openers.editLabel', { name: opener.name })}
                  onClick={() => setDialog({ kind: 'form', opener })}
                >
                  <RowActionIcon action="edit" />
                </button>
                <button
                  type="button"
                  className="dsh-openers-rowaction dsh-openers-rowaction-danger"
                  title={t('openers.deleteLabel', { name: opener.name })}
                  aria-label={t('openers.deleteLabel', { name: opener.name })}
                  onClick={() => setDialog({ kind: 'delete', opener })}
                >
                  <RowActionIcon action="delete" />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {state.conflict === undefined ? null : (
        <p className="dsh-openers-error" role="alert">
          {t('openers.error.writeConflict')}
        </p>
      )}
      {state.writeError === undefined ? null : (
        <p className="dsh-openers-error" role="alert">
          {t('openers.error.saveFailed')}
        </p>
      )}
      {dialog?.kind === 'form' ? (
        <OpenerFormDialog t={t} opener={dialog.opener} platform={view.platform} onClose={() => setDialog(undefined)} />
      ) : null}
      {dialog?.kind === 'delete' ? (
        <DeleteOpenerDialog t={t} opener={dialog.opener} onClose={() => setDialog(undefined)} />
      ) : null}
    </section>
  )
}

/**
 * The four entry points, split into button entries and menu entries (R02.5),
 * each row carrying a three-way segmented control (R02.6). Saving sends the
 * complete object with the store's current revision; controls disable while
 * the write is in flight and a failure is shown inline.
 * @param props - store state, live view, and translation function.
 * @returns the Entry points section.
 */
function EntriesBlock({
  state,
  view,
  t,
}: {
  readonly state: ConfigStoreState
  readonly view: ConfigView
  readonly t: DshClient.Translate
}): ReactNode {
  const saving = state.saving === true

  return (
    <section className="dsh-openers-block">
      <h3 className="dsh-openers-heading">{t('entries.title')}</h3>
      <div className="dsh-openers-entries">
        {ENTRY_GROUPS.map((group) => (
          <div className="dsh-openers-entry-group" key={group.heading}>
            <p className="dsh-openers-entry-group-head">{t(group.heading)}</p>
            {group.keys.map((key) => (
              <fieldset className="dsh-openers-entry-row" key={key}>
                <legend className="dsh-openers-entry-label">{t(`entries.${key}`)}</legend>
                <fieldset
                  className="dsh-openers-segmented"
                  aria-label={t('entries.modeGroup', { name: t(`entries.${key}`) })}
                >
                  {DISPLAY_MODES.map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      className="dsh-openers-segment"
                      aria-pressed={view.entries[key] === mode}
                      disabled={saving}
                      onClick={() => {
                        const nextEntries: Entries = { ...view.entries, [key]: mode }
                        void saveEntries(nextEntries)
                      }}
                    >
                      {t(`entries.mode.${mode}`)}
                    </button>
                  ))}
                </fieldset>
              </fieldset>
            ))}
          </div>
        ))}
      </div>
      {state.saveError === undefined ? null : (
        <p className="dsh-openers-error">{saveErrorMessage(state.saveError, t)}</p>
      )}
    </section>
  )
}

/**
 * The config block: its actions in the section head, the path on its own line,
 * and the inline read error with its schema issues (no modal, per R01.15,
 * R01.24, and R02.7). Opening the config reports a Host refusal through the
 * failure dialog, exactly as the dialog's own open-config action does.
 * @param props - store state, the path to show, copy feedback, copy action, and translation.
 * @returns the Config section.
 */
function ConfigBlock({
  state,
  configPath,
  copyStatus,
  onCopy,
  t,
}: {
  readonly state: ConfigStoreState
  readonly configPath: string
  readonly copyStatus: CopyStatus
  readonly onCopy: (path: string) => void
  readonly t: DshClient.Translate
}): ReactNode {
  const loading = state.status === 'loading'
  const notice = configErrorNotice(state, t)
  return (
    <section className="dsh-openers-block">
      <div className="dsh-openers-block-head">
        <h3 className="dsh-openers-heading">{t('config.title')}</h3>
        <div className="dsh-openers-actions">
          <button
            type="button"
            className="dsh-openers-action"
            disabled={configPath === ''}
            onClick={() => onCopy(configPath)}
          >
            {copyStatus === 'copied' ? t('config.copied') : t('config.copy')}
          </button>
          <button
            type="button"
            className="dsh-openers-action"
            disabled={configPath === ''}
            onClick={() => {
              void openConfigAction()
            }}
          >
            {t('config.open')}
          </button>
          <button
            type="button"
            className="dsh-openers-action"
            disabled={loading || state.saving === true}
            onClick={() => {
              void loadConfig()
            }}
          >
            {t('config.reload')}
          </button>
        </div>
      </div>
      {notice === undefined ? null : (
        <div className="dsh-openers-config-error" role="alert">
          <p className="dsh-openers-config-error-title">{notice.headline}</p>
          {notice.issues.length === 0 ? null : (
            <ul className="dsh-openers-issues">
              {notice.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {loading ? <p className="dsh-openers-muted">{t('config.loading')}</p> : null}
      {configPath === '' ? null : <p className="dsh-openers-config-path">{configPath}</p>}
      {copyStatus === 'failed' ? <p className="dsh-openers-error">{t('config.copyFailed')}</p> : null}
      {notice === undefined ? null : <p className="dsh-openers-hint">{t('config.errorHint')}</p>}
    </section>
  )
}

/**
 * Pick the localized save-failure copy from the Host's error code (R01.19).
 * @param error - the stored write failure.
 * @param t - translation function.
 * @returns the copy to show inline.
 */
function saveErrorMessage(error: ConfigStoreError, t: DshClient.Translate): string {
  if (error.code === 'revision-conflict') return t('entries.error.conflict')
  if (error.code === 'invalid-entries' || error.code === 'invalid-body') return t('entries.error.invalid')
  return t('entries.error.saveFailed')
}
