/**
 * Config-read failure UX (R01.15, R01.24). The Host already names the failure
 * with a stable code and sends the config path plus the schema issues; this
 * module localizes the headline, keeps the technical issue messages, and picks
 * what the read-only config-error menu row does when selected.
 *
 * It never opens the failure dialog: an invalid config is explained inline in
 * Settings and by the menu row, so the dialog stays reserved for launch and
 * explicit open-config failures.
 */
import type { ConfigStoreError, ConfigStoreState } from './config-store'

/** The inline config-error block the settings page renders. */
export interface ConfigErrorNotice {
  /** Localized headline naming the failure. */
  readonly headline: string
  /** Absolute config path, empty when the Host did not report one. */
  readonly path: string
  /** One line per shape issue, already path-prefixed. */
  readonly issues: readonly string[]
}

/** What the config-error menu row may do when selected. */
export interface ConfigErrorActionDeps {
  /** Open the DSH Settings page; absent when the runtime exposes no navigation. */
  readonly openSettings?: () => void
  /** Surface the explanation when Settings cannot be opened. */
  readonly explain: (message: string) => void
}

/**
 * The localized headline for one config read failure (R01.19). The version
 * failure gets its own sentence; anything else points at the document.
 * @param error - the stored read failure.
 * @param t - translation function bound to the `dsh-openers` namespace.
 * @returns the headline to show.
 */
export function configErrorMessage(error: ConfigStoreError, t: DshClient.Translate): string {
  if (error.code === 'config-version-unsupported') return t('config.error.unsupported')
  if (error.code === 'config-invalid') return t('config.error.invalid')
  return t('config.error')
}

/**
 * Build the inline notice for the Config section, or nothing while the store
 * holds no read failure (R01.15). The path is always included when the Host
 * named it, and the issue list is flattened to readable lines.
 * @param state - the shared config store snapshot.
 * @param t - translation function bound to the `dsh-openers` namespace.
 * @returns the notice, or undefined when the store is healthy.
 */
export function configErrorNotice(state: ConfigStoreState, t: DshClient.Translate): ConfigErrorNotice | undefined {
  const error = state.error
  if (error === undefined) return undefined
  return {
    headline: configErrorMessage(error, t),
    path: error.configPath ?? '',
    issues: (error.issues ?? []).map((issue) =>
      issue.path === ''
        ? t('config.error.issueMessage', { message: issue.message })
        : t('config.error.issue', { path: issue.path, message: issue.message }),
    ),
  }
}

/**
 * The explanation the config-error menu row shows when Settings cannot be
 * opened (R01.15). It names the failure and, when known, the file to fix.
 * @param error - the stored read failure.
 * @param t - translation function bound to the `dsh-openers` namespace.
 * @returns the localized explanation.
 */
export function configErrorExplanation(error: ConfigStoreError, t: DshClient.Translate): string {
  const path = error.configPath
  if (path === undefined) return t('menu.configErrorUnavailable')
  return t('menu.configErrorExplanation', { message: configErrorMessage(error, t), path })
}

/**
 * Read the optional settings navigation from the client context. The lookup is
 * intentionally inside a try/catch: Cordis can throw when a service is not
 * registered, and an exception escaping the config-error row's `run` would make
 * the menu registry show its generic failure toast instead of the explanation
 * (R01.15).
 * @param ctx - the Client plugin context, or anything exposing the optional service.
 * @returns the navigation service, or undefined when the runtime has none.
 */
export function optionalSettingsNavigation(
  ctx: Pick<DshClient.Context, 'settingsNavigation'>,
): DshClient.SettingsNavigation | undefined {
  try {
    return ctx.settingsNavigation
  } catch {
    return undefined
  }
}

/**
 * Act on a selected config-error row: open the settings page when the client
 * API allows it, otherwise just explain the problem (R01.15). A settings
 * navigation that exists but fails to open falls back to the explanation too,
 * so the row action can never surface as the menu registry's generic toast.
 * @param error - the stored read failure.
 * @param t - translation function bound to the `dsh-openers` namespace.
 * @param deps - the optional Settings navigation and the explanation surface.
 */
export function runConfigErrorAction(
  error: ConfigStoreError,
  t: DshClient.Translate,
  deps: ConfigErrorActionDeps,
): void {
  if (deps.openSettings !== undefined) {
    try {
      deps.openSettings()
      return
    } catch {
      // Fall through to the explanation; a broken jump is not worth a toast.
    }
  }
  deps.explain(configErrorExplanation(error, t))
}
