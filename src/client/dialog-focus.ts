/**
 * Focus behavior shared by the plugin's modal surfaces (R01.14). Both the
 * opener form dialogs and the failure dialog keep Tab inside the dialog,
 * close on Escape, and close when the backdrop itself is pressed.
 */
import type { KeyboardEvent, MouseEvent } from 'react'

/** Everything Tab can reach inside one dialog. */
const FOCUSABLE = [
  'button:not(:disabled)',
  'input:not(:disabled)',
  'textarea:not(:disabled)',
  'select:not(:disabled)',
  'a[href]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

/**
 * Collect the focusable descendants of one dialog.
 * @param container - the dialog element.
 * @returns its focusable controls, in DOM order.
 */
export function focusableIn(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE))
}

/**
 * Handle Escape and keep Tab inside the dialog.
 * @param event - the dialog's key event.
 * @param container - the dialog element.
 * @param canClose - whether Escape may close the dialog.
 * @param close - the close callback.
 */
export function trapKeyDown(
  event: KeyboardEvent<HTMLElement>,
  container: HTMLElement | null,
  canClose: boolean,
  close: () => void,
): void {
  if (event.key === 'Escape') {
    event.preventDefault()
    if (canClose) close()
    return
  }
  if (event.key !== 'Tab' || container === null) return
  const focusable = focusableIn(container)
  const first = focusable[0]
  const last = focusable[focusable.length - 1]
  if (first === undefined || last === undefined) return
  if (event.shiftKey) {
    if (document.activeElement === first) {
      event.preventDefault()
      last.focus()
    }
    return
  }
  if (document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

/**
 * Close the dialog when the backdrop itself is pressed.
 * @param event - the backdrop mouse event.
 * @param canClose - whether the dialog may close while an action runs.
 * @param close - the close callback.
 */
export function backdropMouseDown(event: MouseEvent<HTMLDivElement>, canClose: boolean, close: () => void): void {
  if (event.target !== event.currentTarget || !canClose) return
  close()
}
