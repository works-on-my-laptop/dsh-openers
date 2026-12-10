/**
 * The add/edit form dialog and the delete confirmation (R01.8, R01.9). Both are
 * portalled to `document.body` because the settings page itself scrolls inside
 * a dialog; the portal stays owned by this component tree and is removed on
 * unmount. Focus starts on the first control, Escape and the backdrop close
 * (unless a save is in flight), and Tab stays inside the dialog.
 */
import { type ChangeEvent, type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { OpenerView, PlatformKind } from '../shared/config'
import type { OpenerField } from '../shared/opener-fields'
import { createOpener, removeOpener, updateOpener } from './config-store'
import { backdropMouseDown, trapKeyDown } from './dialog-focus'
import {
  argsIgnoredForBundle,
  describeOpenerFailure,
  emptyOpenerForm,
  type OpenerFailureCopy,
  type OpenerFormValues,
  openerFormValues,
  openerInputOf,
} from './opener-form'
import { OpenerIcon } from './opener-icon'
import { type OpenerIconSource, openerPreviewIconSource } from './openers'

/** Rendered size of the form's icon preview (R01.12). */
const PREVIEW_ICON_SIZE = 32

/** How long the form waits after a keystroke before asking the Host for a preview. */
const PREVIEW_DEBOUNCE_MS = 250

/** Props shared by both dialogs. */
interface DialogProps {
  /** The `dsh-openers` translation function. */
  readonly t: DshClient.Translate
  /** Close the dialog without writing anything. */
  readonly onClose: () => void
}

/** Add/edit dialog props; no `opener` means create. */
interface OpenerFormDialogProps extends DialogProps {
  readonly opener?: OpenerView
  /** The platform the Host reported, needed for the bundle warning (R03.5). */
  readonly platform: PlatformKind
}

/**
 * Render the add or edit form.
 * @param props - translation, the opener to edit (absent for create), the Host
 * platform, and close.
 * @returns the portalled dialog.
 */
export function OpenerFormDialog({ t, opener, platform, onClose }: OpenerFormDialogProps): ReactNode {
  const editing = opener !== undefined
  const [values, setValues] = useState<OpenerFormValues>(() =>
    opener === undefined ? emptyOpenerForm() : openerFormValues(opener),
  )
  const [failure, setFailure] = useState<OpenerFailureCopy | undefined>(undefined)
  const [saving, setSaving] = useState(false)
  // R03.5: a successful save whose launch form drops the template keeps the
  // dialog open so the result is visible instead of closing silently.
  const [argsIgnoredSaved, setArgsIgnoredSaved] = useState(false)
  const locked = saving || argsIgnoredSaved
  const [preview, setPreview] = useState<OpenerIconSource>(() =>
    openerPreviewIconSource({ exe: values.exe, icon: values.icon }),
  )
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const nameRef = useRef<HTMLInputElement | null>(null)

  useEffect(() => {
    nameRef.current?.focus()
  }, [])

  // The preview follows the current exe and icon inputs through the Host's
  // icon chain, debounced so typing a path does not request every keystroke.
  // A blank exe or any Host failure leaves the inline generic glyph (R01.12).
  const previewExe = values.exe
  const previewIcon = values.icon
  useEffect(() => {
    const timer = setTimeout(() => {
      setPreview(openerPreviewIconSource({ exe: previewExe, icon: previewIcon }))
    }, PREVIEW_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [previewExe, previewIcon])

  /** Replace part of the form state. */
  const change = (patch: Partial<OpenerFormValues>): void => {
    setValues((current) => ({ ...current, ...patch }))
  }

  /** Save through the shared store; the dialog stays open with the reason on failure. */
  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault()
    if (locked) return
    setSaving(true)
    setFailure(undefined)
    const input = openerInputOf(values)
    const result = opener === undefined ? await createOpener(input) : await updateOpener(opener.id, input)
    if (result.ok) {
      if (result.argsIgnored === true) {
        setArgsIgnoredSaved(true)
        setSaving(false)
        return
      }
      onClose()
      return
    }
    setFailure(describeOpenerFailure(result.error, t))
    setSaving(false)
  }

  /** The inline error beside one field. */
  const fieldError = (field: OpenerField): ReactNode =>
    failure?.field?.field === field ? (
      <p className="dsh-openers-field-error" role="alert">
        {failure.field.message}
      </p>
    ) : null

  return createPortal(
    <div
      ref={dialogRef}
      className="dsh-openers-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dsh-openers-opener-form-title"
      onMouseDown={(event) => backdropMouseDown(event, !saving, onClose)}
      onKeyDown={(event) => trapKeyDown(event, dialogRef.current, !saving, onClose)}
    >
      <div className="dsh-openers-modal">
        <h2 className="dsh-openers-modal-title" id="dsh-openers-opener-form-title">
          {editing ? t('openers.form.editTitle') : t('openers.form.addTitle')}
        </h2>
        {argsIgnoredSaved ? (
          <p className="dsh-openers-notice" role="status">
            {t('openers.form.argsIgnoredSaved')}
          </p>
        ) : null}
        <form
          className="dsh-openers-form"
          onSubmit={(event) => {
            void submit(event)
          }}
        >
          {failure?.form === undefined ? null : (
            <p className="dsh-openers-error" role="alert">
              {failure.form}
            </p>
          )}

          <label className="dsh-openers-field">
            <span className="dsh-openers-field-label">{t('openers.form.name')}</span>
            <input
              ref={nameRef}
              className="dsh-openers-input"
              type="text"
              value={values.name}
              disabled={locked}
              onChange={(event: ChangeEvent<HTMLInputElement>) => change({ name: event.target.value })}
            />
          </label>
          {fieldError('name')}

          <label className="dsh-openers-field">
            <span className="dsh-openers-field-label">{t('openers.form.exe')}</span>
            <input
              className="dsh-openers-input"
              type="text"
              value={values.exe}
              disabled={locked}
              onChange={(event: ChangeEvent<HTMLInputElement>) => change({ exe: event.target.value })}
            />
            <span className="dsh-openers-hint">{t('openers.form.exeHint')}</span>
          </label>
          {fieldError('exe')}

          <label className="dsh-openers-field">
            <span className="dsh-openers-field-label">{t('openers.form.args')}</span>
            <textarea
              className="dsh-openers-textarea"
              rows={4}
              value={values.argsText}
              disabled={locked}
              onChange={(event: ChangeEvent<HTMLTextAreaElement>) => change({ argsText: event.target.value })}
            />
            <span className="dsh-openers-hint">{t('openers.form.argsHint')}</span>
            {argsIgnoredForBundle(values, platform) ? (
              <span className="dsh-openers-hint" role="status">
                {t('openers.form.argsIgnoredBundle')}
              </span>
            ) : null}
          </label>
          {fieldError('args')}

          <label className="dsh-openers-field">
            <span className="dsh-openers-field-label">{t('openers.form.icon')}</span>
            <input
              className="dsh-openers-input"
              type="text"
              value={values.icon}
              disabled={locked}
              onChange={(event: ChangeEvent<HTMLInputElement>) => change({ icon: event.target.value })}
            />
            <span className="dsh-openers-hint">{t('openers.form.iconHint')}</span>
          </label>
          {fieldError('icon')}

          <div className="dsh-openers-field">
            <span className="dsh-openers-field-label">{t('openers.form.iconPreview')}</span>
            <span className="dsh-openers-icon-preview">
              <OpenerIcon source={preview} size={PREVIEW_ICON_SIZE} />
            </span>
          </div>

          <label className="dsh-openers-field-check">
            <input
              type="checkbox"
              checked={values.enabled}
              disabled={locked}
              onChange={(event: ChangeEvent<HTMLInputElement>) => change({ enabled: event.target.checked })}
            />
            <span>{t('openers.form.enabled')}</span>
          </label>
          {fieldError('enabled')}

          <div className="dsh-openers-modal-actions">
            {argsIgnoredSaved ? (
              <button type="button" className="dsh-openers-action dsh-openers-primary" onClick={onClose}>
                {t('openers.form.close')}
              </button>
            ) : (
              <>
                <button type="button" className="dsh-openers-action" disabled={saving} onClick={onClose}>
                  {t('openers.form.cancel')}
                </button>
                <button type="submit" className="dsh-openers-action dsh-openers-primary" disabled={saving}>
                  {saving ? t('openers.form.saving') : t('openers.form.save')}
                </button>
              </>
            )}
          </div>
        </form>
      </div>
    </div>,
    document.body,
  )
}

/** Delete confirmation props. */
interface DeleteOpenerDialogProps extends DialogProps {
  readonly opener: OpenerView
}

/**
 * Render the delete confirmation, naming the opener it removes (R01.8).
 * @param props - translation, the opener to delete, and close.
 * @returns the portalled dialog.
 */
export function DeleteOpenerDialog({ t, opener, onClose }: DeleteOpenerDialogProps): ReactNode {
  const [saving, setSaving] = useState(false)
  const [failure, setFailure] = useState<string | undefined>(undefined)
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const confirmRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    confirmRef.current?.focus()
  }, [])

  /** Delete through the shared store; a failure keeps the dialog open. */
  const confirm = async (): Promise<void> => {
    if (saving) return
    setSaving(true)
    setFailure(undefined)
    const result = await removeOpener(opener.id)
    if (result.ok) {
      onClose()
      return
    }
    const copy = describeOpenerFailure(result.error, t)
    setFailure(copy.form ?? t('openers.error.generic'))
    setSaving(false)
  }

  return createPortal(
    <div
      ref={dialogRef}
      className="dsh-openers-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dsh-openers-delete-title"
      onMouseDown={(event) => backdropMouseDown(event, !saving, onClose)}
      onKeyDown={(event) => trapKeyDown(event, dialogRef.current, !saving, onClose)}
    >
      <div className="dsh-openers-modal">
        <h2 className="dsh-openers-modal-title" id="dsh-openers-delete-title">
          {t('openers.delete.title')}
        </h2>
        <p className="dsh-openers-modal-text">{t('openers.delete.message', { name: opener.name })}</p>
        {failure === undefined ? null : (
          <p className="dsh-openers-error" role="alert">
            {failure}
          </p>
        )}
        <div className="dsh-openers-modal-actions">
          <button type="button" className="dsh-openers-action" disabled={saving} onClick={onClose}>
            {t('openers.delete.cancel')}
          </button>
          <button
            ref={confirmRef}
            type="button"
            className="dsh-openers-action dsh-openers-danger"
            disabled={saving}
            onClick={() => {
              void confirm()
            }}
          >
            {t('openers.delete.confirm')}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
