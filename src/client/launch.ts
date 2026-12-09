/**
 * The two Host actions the Client performs, with their failure policy in one
 * place (R01.14, R01.24): launching an opener and opening the config folder.
 *
 * Success is silent. Every failure is reported to the shared failure store,
 * which the `shell.overlay` dialog renders; the dialog's Retry re-runs the same
 * action, so this module never needs a per-call-site error branch.
 */
import type { OpenerView } from '../shared/config'
import { ApiError, openConfigFile, openWorkspace } from './api'
import type { FailureReport } from './failure-copy'
import { reportFailure } from './failure-store'

/**
 * Reduce a caught request failure to its coded, technical report. A transport
 * failure has no Host code, so it becomes `request-failed`.
 * @param error - thrown `ApiError` or transport error.
 * @returns the stable code and the technical message.
 */
export function failureOf(error: unknown): FailureReport {
  if (error instanceof ApiError) {
    return {
      code: error.code,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
    }
  }
  return {
    code: 'request-failed',
    message: error instanceof Error ? error.message : String(error),
  }
}

/**
 * Ask the Host to launch one opener, reporting a failure through the dialog.
 * @param opener - the opener the user chose.
 * @param directory - absolute workspace directory.
 * @returns settles after the launch was accepted or its failure was reported.
 */
export async function launchOpener(opener: Pick<OpenerView, 'id' | 'name'>, directory: string): Promise<void> {
  try {
    await openWorkspace(opener.id, directory)
  } catch (error) {
    reportFailure(failureOf(error), {
      openerName: opener.name,
      directory,
      retry: () => launchOpener(opener, directory),
    })
  }
}

/**
 * Ask the Host to open the folder that holds the config file, reporting a
 * failure through the same dialog (R01.24, R02.7). The captured retry is this
 * action itself.
 * @returns settles after the Host accepted the open or its failure was reported.
 */
export async function openConfigAction(): Promise<void> {
  try {
    await openConfigFile()
  } catch (error) {
    reportFailure(failureOf(error), { retry: () => openConfigAction() })
  }
}
