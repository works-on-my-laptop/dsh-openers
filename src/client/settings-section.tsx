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
 * and delete actions, and the empty state that keeps the add action visible
 * (R01.8, R01.23). Up is disabled on the first row and Down on the last; both
 * persist immediately, and the enabled switch persists immediately too.
 * Disabled openers stay in this list but disappear from every entry point.
 * Each row shows the icon chain through the Host URL; a 404 or a failed load
 * leaves the inline generic glyph (R01.12). The icon remounts when the view's
 * revision changes, so an edited icon is fetched again instead of staying stale.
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
          <button type="button" className="dsh-openers-action" onClick={() => setDialog({ kind: 'form' })}>
            {t('openers.add')}
          </button>
        </div>
      ) : (
        <ul className="dsh-openers-openers">
          {view.openers.map((opener, index) => (
            <li className="dsh-openers-opener" key={opener.id}>
              <span className="dsh-openers-opener-icon" aria-hidden="true">
                <OpenerIcon
                  key={`${opener.id}:${view.revision}`}
                  source={openerIconSource(opener)}
                  size={SETTINGS_ICON_SIZE}
                />
              </span>
              <span className="dsh-openers-opener-info">
                <span className="dsh-openers-opener-head">
                  <span className="dsh-openers-opener-name">{opener.name}</span>
                  <span className="dsh-openers-opener-state">
                    {opener.enabled ? t('openers.enabled') : t('openers.disabled')}
                  </span>
                </span>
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
                  className="dsh-openers-action"
                  disabled={saving || index === 0}
                  onClick={() => move(index, -1)}
                >
                  {t('openers.moveUp')}
                </button>
                <button
                  type="button"
                  className="dsh-openers-action"
                  disabled={saving || index === lastIndex}
                  onClick={() => move(index, 1)}
                >
                  {t('openers.moveDown')}
                </button>
                <button
                  type="button"
                  className="dsh-openers-action"
                  onClick={() => setDialog({ kind: 'form', opener })}
                >
                  {t('openers.edit')}
                </button>
                <button
                  type="button"
                  className="dsh-openers-action"
                  onClick={() => setDialog({ kind: 'delete', opener })}
                >
                  {t('openers.delete')}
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
        <OpenerFormDialog t={t} opener={dialog.opener} onClose={() => setDialog(undefined)} />
      ) : null}
      {dialog?.kind === 'delete' ? (
        <DeleteOpenerDialog t={t} opener={dialog.opener} onClose={() => setDialog(undefined)} />
      ) : null}
    </section>
  )
}

/**
 * The four entry points and their three display modes. Saving sends the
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
      <p className="dsh-openers-hint">{t('entries.hint')}</p>
      <div className="dsh-openers-modes-list">
        {ENTRY_KEYS.map((key) => (
          <fieldset className="dsh-openers-modes-row" key={key}>
            <legend className="dsh-openers-modes-label">{t(`entries.${key}`)}</legend>
            <div className="dsh-openers-modes">
              {DISPLAY_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className="dsh-openers-mode"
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
            </div>
          </fieldset>
        ))}
      </div>
      {state.saveError === undefined ? null : (
        <p className="dsh-openers-error">{saveErrorMessage(state.saveError, t)}</p>
      )}
    </section>
  )
}

/**
 * The config block: read-only path, copy, open, reload, and the inline read
 * error with its path and schema issues (no modal, per R01.15 and R01.24).
 * Opening the file reports a Host refusal through the failure dialog, exactly
 * as the dialog's own open-config action does.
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
      <h3 className="dsh-openers-heading">{t('config.title')}</h3>
      {notice === undefined ? null : (
        <div className="dsh-openers-error-block" role="alert">
          <p className="dsh-openers-error">{notice.headline}</p>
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
      {configPath === '' ? null : (
        <dl className="dsh-openers-config">
          <dt>{t('config.path')}</dt>
          <dd>
            <code>{configPath}</code>
          </dd>
        </dl>
      )}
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
