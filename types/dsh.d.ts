/**
 * The local DSH compatibility layer.
 *
 * DeepSeek Harness supplies the Host and Client runtimes to the installed
 * plugin; none of its packages are installed in this repository. This global
 * declaration file therefore names the only Host and Client faces this plugin
 * touches, so `tsc` type-checks the plugin without pretending to depend on
 * Harness packages. When DSH upgrades, this file is the single place to fix.
 *
 * It stays a script (no imports/exports): the interfaces below are global on
 * purpose, which lets source files reference `DshHost.*` / `DshClient.*`
 * without an import that would end up in a bundle.
 */

/** The HTTP request facts a Host route handler reads. */
interface DshHostRequest extends AsyncIterable<Uint8Array | string> {
  readonly method?: string | undefined
  readonly headers: Readonly<Record<string, string | readonly string[] | undefined>>
  /** Request target, including the path segment dynamic routes read. */
  readonly url?: string | undefined
  /** Drain the remaining request body when a handler refuses it early. */
  resume?(): void
}

/** The response surface a Host route handler owns. */
interface DshHostResponse {
  statusCode: number
  setHeader(name: string, value: string | number | readonly string[]): void
  end(body?: string | Uint8Array): void
}

declare namespace DshHost {
  /** One named route registered on the composition's web server. */
  interface Route {
    kind: 'exact' | 'prefix'
    path: string
    handler: (req: DshHostRequest, res: DshHostResponse) => void | Promise<void>
  }

  /** The browser HTTP carrier service: named routes with direct response ownership. */
  interface WebServer {
    register(route: Route): () => void
  }

  /** The trust fence: rejects a request before dispatch, or lets it proceed. */
  interface Connection {
    requestRejection(request: { headers: DshHostRequest['headers'] }): 401 | 403 | undefined
  }

  /** The Host plugin context slice this plugin uses. */
  interface Context {
    effect(execute: () => () => void, label?: string): () => void
    webServer: WebServer
    connection: Connection
  }
}

declare namespace DshClient {
  /** One bound translation function for a locale namespace. */
  type Translate = (key: string, params?: Record<string, string | number>) => string

  /** A disposer returned by every client registration. */
  type Disposer = () => void

  /** The browser locale registry. */
  interface Locale {
    register(namespace: string, dictionaries: { zh: Record<string, string>; en: Record<string, string> }): Disposer
    bind(namespace: string): Translate
  }

  /** Options accepted by a slot registration (the subset this plugin sets). */
  interface SlotRegistrationOptions {
    name: string
    id?: string
    /** Key of a keyed slot cell; the owner dispatches by this key. */
    key?: string
    order?: number
    label?: string | (() => string)
    locale?: string
  }

  /** Standard props the renderer hands a slot component registered with `locale`. */
  interface SlotComponentProps {
    t: Translate
  }

  /** The slice of the sessions store a session-scoped slot component may select from. */
  interface SessionsState {
    readonly byId: Readonly<Record<string, { readonly cwd?: string | undefined }>>
  }

  /** Snapshot selector hook the renderer supplies to session-scoped slot components. */
  type UseSessions = <T>(selector: (state: SessionsState) => T) => T

  /** Standard props the renderer adds to a session-scoped list slot. */
  interface SessionSlotComponentProps extends SlotComponentProps {
    readonly sessionId: string
    readonly useSessions: UseSessions
  }

  /** One slot component; the renderer supplies both shared and session props. */
  type SlotComponent = (props: SlotComponentProps & SessionSlotComponentProps) => unknown

  /** Keyed icon cell of a context menu: the action's captured icon metadata. */
  interface ContextMenuIconProps {
    readonly icon: ContextMenuIcon
  }

  /** Component registered under one `contextMenu.icon` key. */
  type ContextMenuIconComponent = (props: ContextMenuIconProps) => unknown

  /** The client slot registry. */
  interface Slots {
    /** Register one keyed cell, such as a `contextMenu.icon` glyph. */
    register(options: SlotRegistrationOptions & { key: string }, component: ContextMenuIconComponent): Disposer
    register(options: SlotRegistrationOptions, component: SlotComponent): Disposer
    inject(name: string, callback: () => Disposer): Disposer
  }

  /** Key and optional image URL carried by a context-menu action's icon. */
  interface ContextMenuIcon {
    /** Keyed slot component that renders this icon. */
    key: string
    /** Same-origin image URL; omitted for an inline glyph. */
    src?: string
  }

  /** One context-menu row contributed by a `resolve` callback. */
  interface ContextMenuAction {
    id: string
    label: string
    /** Execute the row; a parent row with `children` carries none. */
    run?: () => void | Promise<void>
    children?: readonly ContextMenuAction[]
    disabled?: boolean
    icon?: ContextMenuIcon
  }

  /**
   * The context-menu definition a plugin registers for one target family.
   * `TValue` is the shape of the captured `{kind, value}` target the plugin
   * opens or the host target passes; `resolve` runs per opening.
   */
  interface ContextMenuDefinition<TValue = unknown> {
    id: string
    target: string
    order?: number
    resolve: (
      value: TValue,
      signal?: AbortSignal,
    ) => readonly ContextMenuAction[] | Promise<readonly ContextMenuAction[]>
  }

  /** The client context-menu registry. */
  interface ContextMenus {
    register<TValue = unknown>(definition: ContextMenuDefinition<TValue>): Disposer
    open(target: { kind: string; value: unknown }, position: { x: number; y: number }): void
    notify(message: string, success?: boolean): void
  }

  /** The client session store (declared for reading a session's workspace directory). */
  interface Sessions {
    list: {
      getSnapshot(): { byId: Readonly<Record<string, { cwd?: string }>> }
    }
  }

  /**
   * Optional settings navigation a future runtime may expose as a service.
   * The installed 0.2.2-rc.5 client has no such service, so the config-error
   * row falls back to explaining the failure; when one appears, the row opens
   * the named section instead.
   */
  interface SettingsNavigation {
    open(sectionId?: string): void
  }

  /** The Client plugin context slice this plugin uses. */
  interface Context {
    effect(execute: () => Disposer, label?: string): Disposer
    locale: Locale
    slots: Slots
    contextMenus: ContextMenus
    sessions: Sessions
    /** Optional settings navigation; absent on runtimes without one. */
    settingsNavigation?: SettingsNavigation
  }

  /** One bundle factory submitted to the page's module table. */
  interface ModuleRegistration {
    /** Module-table key; must equal the package name. */
    id: string
    /** Runs once at materialization and returns the bundle's exports. */
    factory: (require: (specifier: string) => unknown) => Record<string, unknown>
  }

  /** The page module loader facade the bundle script registers itself with. */
  interface ModuleLoader {
    load(registration: ModuleRegistration): void
  }
}

interface Window {
  __ModuleLoader__?: DshClient.ModuleLoader
}
