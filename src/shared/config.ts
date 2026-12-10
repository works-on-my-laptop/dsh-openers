/**
 * Shared config vocabulary: the four entry points, their display modes, the
 * R01.3 defaults, and the wire view of one config document. Pure values and
 * types only — no Node, no DOM, no validation dependency.
 */

/** The four entry points, in interface order (R01.5). */
export const ENTRY_KEYS = ['headerButton', 'heroButton', 'sessionHeader', 'workspaceRow'] as const

/** One configurable entry point. */
export type EntryKey = (typeof ENTRY_KEYS)[number]

/** How one entry point displays the openers (R01.2). */
export const DISPLAY_MODES = ['hidden', 'menu', 'flat'] as const

/** One display mode. */
export type DisplayMode = (typeof DISPLAY_MODES)[number]

/** The display mode of every entry point. */
export type Entries = Readonly<Record<EntryKey, DisplayMode>>

/** R01.3 defaults for a config file that has never been written. */
export const DEFAULT_ENTRIES: Entries = Object.freeze({
  headerButton: 'flat',
  heroButton: 'flat',
  sessionHeader: 'menu',
  workspaceRow: 'menu',
})

/** The only config document version this plugin writes and reads (R01.2). */
export const CONFIG_VERSION = 1

/**
 * The platform kinds the Host can report (R03.1). `unsupported` still answers
 * path checks, so the Client can name the platform it is talking to.
 */
export const PLATFORM_KINDS = ['windows', 'darwin', 'linux', 'unsupported'] as const

/** One platform kind the Host can report. */
export type PlatformKind = (typeof PLATFORM_KINDS)[number]

/** One configured opener, in config order (R01.2). */
export interface Opener {
  id: string
  name: string
  exe: string
  args: readonly string[]
  icon: string | null
  enabled: boolean
}

/** The persisted config document (R01.2). */
export interface ConfigDocument {
  version: number
  revision: number
  openers: readonly Opener[]
  entries: Entries
}

/**
 * One opener as served to the Client: the configured fields plus whether this
 * host can launch its target when the view was read (R01.11, R03.14).
 */
export interface OpenerView extends Opener {
  available: boolean
}

/** The wire view served by `GET /dsh-openers/config`. */
export interface ConfigView {
  revision: number
  configPath: string
  /** Which platform implementation answered (R03.1); the Client needs it for platform-shaped hints. */
  platform: PlatformKind
  entries: Entries
  openers: readonly OpenerView[]
}

/**
 * The document a config file that has never been written stands for
 * (R01.1, R01.3, R01.23).
 * @returns version 1, revision 0, no openers, default entry modes.
 */
export function defaultConfigDocument(): ConfigDocument {
  return {
    version: CONFIG_VERSION,
    revision: 0,
    openers: [],
    entries: DEFAULT_ENTRIES,
  }
}

/**
 * Turn one document into the Client-facing view, marking every opener's
 * launchability independently (R01.11, R03.14).
 * @param document - the validated config document.
 * @param configPath - absolute path the document was read from.
 * @param platform - the platform implementation that is answering (R03.1).
 * @param isAvailable - whether one opener's target can be launched on this host.
 * @returns the config view.
 */
export function buildConfigView(
  document: ConfigDocument,
  configPath: string,
  platform: PlatformKind,
  isAvailable: (opener: Opener) => boolean,
): ConfigView {
  return {
    revision: document.revision,
    configPath,
    platform,
    entries: document.entries,
    openers: document.openers.map((opener) => ({ ...opener, available: isAvailable(opener) })),
  }
}

/**
 * The empty, default view for a config file that does not exist yet
 * (R01.1, R01.3, R01.23).
 * @param configPath - absolute path the Host would read.
 * @param platform - the platform implementation that is answering (R03.1).
 * @returns the default config view.
 */
export function emptyConfigView(configPath: string, platform: PlatformKind): ConfigView {
  return buildConfigView(defaultConfigDocument(), configPath, platform, () => false)
}
