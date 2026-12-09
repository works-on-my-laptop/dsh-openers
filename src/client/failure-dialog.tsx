/**
 * The failure dialog (R01.14), rendered through the frame-wide `shell.overlay`
 * list slot. It shows the localized failure type, the opener and directory the
 * attempt targeted, and the raw technical error, with Copy error, Dismiss, and
 * the one contextual action the server code allows: open the config folder for
 * a config-related failure, retry for a launch failure.
 *
 * The dialog never closes on a timer. Escape and the backdrop dismiss it, focus
 * starts inside and Tab stays inside, and the store remembers the dismissed
 * failure so it cannot immediately reopen. Copy and retry are the only writes;
 * a successful retry closes the dialog because the store sees no new failure.
 */
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { backdropMouseDown, trapKeyDown } from './dialog-focus'
import { describeFailure } from './failure-copy'
import { dismissFailure, retryFailure } from './failure-store'
import { openConfigAction } from './launch'
import { useFailureState } from './use-failure-store'

/** Feedback for the Copy error button. */
type CopyStatus = 'idle' | 'copied' | 'failed'

/**
 * Render the failure dialog.
 * @param props - slot props; `t` comes from the registered locale namespace.
 * @returns the dialog, or null while no failure is reported.
 */
export function FailureDialog({ t }: DshClient.SlotComponentProps): ReactNode {
  const state = useFailureState()
  const entry = state.current
  const [copyStatus, setCopyStatus] = useState<CopyStatus>('idle')
  const [retrying, setRetrying] = useState(false)
  const dialogRef = useRef<HTMLDivElement | null>(null)
  const dismissRef = useRef<HTMLButtonElement | null>(null)

  // Reset the transient copy/retry feedback when a different failure replaces
  // this one, and start focus on the dismissing action.
  useEffect(() => {
    setCopyStatus('idle')
    setRetrying(false)
    dismissRef.current?.focus()
  }, [entry])

  if (entry === undefined) return null
  const copy = describeFailure(entry.failure, entry.facts, t)

  const copyError = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(copy.copyText)
      setCopyStatus('copied')
    } catch {
      setCopyStatus('failed')
    }
  }

  const retry = async (): Promise<void> => {
    if (retrying) return
    setRetrying(true)
    await retryFailure()
    setRetrying(false)
  }

  return (
    <div
      ref={dialogRef}
      className="dsh-openers-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="dsh-openers-failure-title"
      onMouseDown={(event) => backdropMouseDown(event, !retrying, dismissFailure)}
      onKeyDown={(event) => trapKeyDown(event, dialogRef.current, !retrying, dismissFailure)}
    >
      <div className="dsh-openers-modal">
        <h2 className="dsh-openers-modal-title" id="dsh-openers-failure-title">
          {copy.title}
        </h2>
        <dl className="dsh-openers-failure-facts">
          <div className="dsh-openers-failure-fact">
            <dt className="dsh-openers-failure-label">{t('failure.field.type')}</dt>
            <dd className="dsh-openers-failure-value">{copy.type}</dd>
          </div>
          {copy.openerName === undefined ? null : (
            <div className="dsh-openers-failure-fact">
              <dt className="dsh-openers-failure-label">{t('failure.field.opener')}</dt>
              <dd className="dsh-openers-failure-value">{copy.openerName}</dd>
            </div>
          )}
          {copy.directory === undefined ? null : (
            <div className="dsh-openers-failure-fact">
              <dt className="dsh-openers-failure-label">{t('failure.field.directory')}</dt>
              <dd className="dsh-openers-failure-value">{copy.directory}</dd>
            </div>
          )}
        </dl>
        <div className="dsh-openers-failure-raw-block">
          <p className="dsh-openers-failure-label">{t('failure.field.raw')}</p>
          <pre className="dsh-openers-failure-raw">{copy.rawError}</pre>
        </div>
        {copyStatus === 'failed' ? (
          <p className="dsh-openers-error" role="alert">
            {t('failure.copyFailed')}
          </p>
        ) : null}
        <div className="dsh-openers-failure-actions">
          <button
            type="button"
            className="dsh-openers-action"
            onClick={() => {
              void copyError()
            }}
          >
            {copyStatus === 'copied' ? t('failure.copied') : t('failure.copy')}
          </button>
          {copy.action === 'open-config' ? (
            <button
              type="button"
              className="dsh-openers-action"
              onClick={() => {
                void openConfigAction()
              }}
            >
              {t('failure.openConfig')}
            </button>
          ) : null}
          {copy.action === 'retry' ? (
            <button
              type="button"
              className="dsh-openers-action dsh-openers-primary"
              disabled={retrying}
              onClick={() => {
                void retry()
              }}
            >
              {retrying ? t('failure.retrying') : t('failure.retry')}
            </button>
          ) : null}
          <button ref={dismissRef} type="button" className="dsh-openers-action" onClick={dismissFailure}>
            {t('failure.dismiss')}
          </button>
        </div>
      </div>
    </div>
  )
}
