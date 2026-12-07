/**
 * Browser half of dsh-openers. It owns the locale dictionary and stylesheet,
 * the shared config and failure stores, the settings page, the four entry
 * points, the failure dialog, the keyed opener icon, and the plugin's own
 * openers popup target.
 *
 * Entry points: `headerButton` and `heroButton` are session-scoped button slots;
 * `sessionHeader` and `workspaceRow` are context-menu targets resolved per open.
 * The session row menu is deliberately not a target (R01.5): openers must not
 * share a menu with destructive session actions.
 *
 * Every registration goes through `ctx.effect` or `ctx.slots.inject`, so
 * unloading the plugin removes all of them (R01.25).
 */
import { optionalSettingsNavigation, runConfigErrorAction } from './config-error'
import { ensureConfigLoaded, getConfigState, resetConfigStore } from './config-store'
import { EntryButtons } from './entry-buttons'
import { FailureDialog } from './failure-dialog'
import { resetFailureStore } from './failure-store'
import { en, zh } from './locales'
import { menuActionsForState, popupActionsForState } from './menu-rows'
import { ContextMenuOpenerIcon } from './opener-icon'
import { OPENERS_ICON_KEY } from './openers'
import { SettingsSection } from './settings-section'
import { installStyles } from './styles'

/** Locale namespace owned by this plugin (R01.19). */
export const NS = 'dsh-openers'

/** Target kind of the plugin's own openers popup (interface table, R01.5). */
export const OPENERS_MENU_KIND = 'dsh-openers.openers'

/** Settings section id; also the id a settings navigation would open. */
const SETTINGS_SECTION_ID = NS

/** The value captured when a button entry opens the openers popup. */
export interface OpenersMenuValue {
  /** Absolute workspace directory the popup's openers receive. */
  readonly path: string
}

/** Client services the plugin needs before it can contribute. */
export const inject = ['slots', 'locale', 'contextMenus', 'sessions']

/**
 * Context-menu contribution orders inside a target (R01.5, R01.6). The session
 * header menu keeps its place before feedback (600) and after export (100); the
 * workspace row menu goes first, ahead of rename (100), open-in-app (200), and
 * delete (300). It is negative so it also beats a contribution that leaves the
 * order at its 0 default.
 */
const SESSION_MENU_ORDER = 510
const WORKSPACE_MENU_ORDER = -1

/**
 * Register the plugin's Client contributions.
 * @param ctx - Client plugin context supplied by DSH.
 */
export function apply(ctx: DshClient.Context): void {
  const t = ctx.locale.bind(NS)

  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-openers: dictionaries')
  ctx.effect(() => installStyles(), 'dsh-openers: styles')
  ctx.effect(() => () => resetConfigStore(), 'dsh-openers: config store')
  ctx.effect(() => () => resetFailureStore(), 'dsh-openers: failure store')

  /** Open the plugin's openers popup at a viewport point. */
  const openMenu = (path: string, point: { x: number; y: number }): void => {
    ctx.contextMenus.open({ kind: OPENERS_MENU_KIND, value: { path } }, point)
  }

  /**
   * The config-error row opens the Openers settings section when the runtime
   * exposes settings navigation, and otherwise explains the failure where the
   * menu action can be seen (R01.15). `settingsNavigation` is optional, and the
   * lookup itself may throw when Cordis has no such service, so it goes through
   * `optionalSettingsNavigation`; an exception here would make the menu
   * registry show its generic failure toast instead of this explanation.
   */
  const explainConfigError = (): void => {
    const error = getConfigState().error
    if (error === undefined) return
    const navigation = optionalSettingsNavigation(ctx)
    runConfigErrorAction(error, t, {
      ...(navigation === undefined ? {} : { openSettings: () => navigation.open(SETTINGS_SECTION_ID) }),
      explain: (message: string) => ctx.contextMenus.notify(message, false),
    })
  }

  // A `menu`-mode button entry opens this target; its rows are the usable
  // openers listed flat, resolved per opening from the shared store and the
  // current locale. An invalid config contributes the config-error row only.
  ctx.effect(
    () =>
      ctx.contextMenus.register<OpenersMenuValue>({
        id: OPENERS_MENU_KIND,
        target: OPENERS_MENU_KIND,
        order: 0,
        resolve: ({ path }) => popupActionsForState(getConfigState(), path, t, explainConfigError),
      }),
    'dsh-openers: openers popup',
  )

  // The Session Header "⋯" menu. The captured session selects its workspace
  // directory at opening time; a session without one contributes nothing.
  ctx.effect(
    () =>
      ctx.contextMenus.register<{ readonly sessionId: string }>({
        id: 'dsh-openers.session-header',
        target: 'sessionHeader',
        order: SESSION_MENU_ORDER,
        resolve: async ({ sessionId }) => {
          await ensureConfigLoaded()
          const directory = ctx.sessions.list.getSnapshot().byId[sessionId]?.cwd
          return menuActionsForState(getConfigState(), 'sessionHeader', directory, t, explainConfigError)
        },
      }),
    'dsh-openers: session header menu',
  )

  // The Workspace row menu; its captured `path` is the directory to open.
  // There is intentionally no `session` target registration (R01.5).
  ctx.effect(
    () =>
      ctx.contextMenus.register<{ readonly path: string }>({
        id: 'dsh-openers.workspace-row',
        target: 'workspace',
        order: WORKSPACE_MENU_ORDER,
        resolve: async ({ path }) => {
          await ensureConfigLoaded()
          return menuActionsForState(getConfigState(), 'workspaceRow', path, t, explainConfigError)
        },
      }),
    'dsh-openers: workspace row menu',
  )

  // The frame-wide failure dialog (R01.14). Every launch path reports into the
  // failure store; this registration only renders it.
  ctx.slots.inject('shell.overlay', () =>
    ctx.slots.register(
      {
        name: 'shell.overlay',
        id: 'dsh-openers.failure',
        locale: NS,
      },
      FailureDialog,
    ),
  )

  // Every opener row names this keyed cell; it renders the configured custom
  // image and falls back to the inline glyph when loading fails (R01.12).
  ctx.slots.inject('contextMenu.icon', () =>
    ctx.slots.register({ name: 'contextMenu.icon', key: OPENERS_ICON_KEY }, ContextMenuOpenerIcon),
  )

  ctx.slots.inject('settings.section', () =>
    ctx.slots.register(
      {
        name: 'settings.section',
        id: 'dsh-openers',
        order: 200,
        label: () => t('section.label'),
        locale: NS,
      },
      SettingsSection,
    ),
  )

  ctx.slots.inject('conversation.session.header.actions', () =>
    ctx.slots.register(
      {
        name: 'conversation.session.header.actions',
        id: 'dsh-openers',
        order: 30,
        locale: NS,
      },
      (props: DshClient.SessionSlotComponentProps) => EntryButtons({ ...props, entry: 'headerButton', openMenu }),
    ),
  )

  ctx.slots.inject('conversation.hero.options', () =>
    ctx.slots.register(
      {
        name: 'conversation.hero.options',
        id: 'dsh-openers',
        order: 30,
        locale: NS,
      },
      (props: DshClient.SessionSlotComponentProps) => EntryButtons({ ...props, entry: 'heroButton', openMenu }),
    ),
  )
}
