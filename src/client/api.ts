/**
 * The browser half of the Host API (R01.18). Every request is same-origin, no
 * cache, and failure bodies are read back as the unified `{code, message,
 * details?}` shape so later UI can name the failure instead of showing an HTTP
 * status.
 */
import type { ConfigView, Entries, OpenerView } from '../shared/config'

/** The config view route (R01.18). */
export const CONFIG_ROUTE = '/dsh-openers/config'

/** The entries write route (R01.16). */
export const ENTRIES_ROUTE = '/dsh-openers/entries'

/** The order write route (R01.2, R01.16). */
export const ORDER_ROUTE = '/dsh-openers/order'

/** The opener create collection (R01.8, R01.9). */
export const OPENERS_ROUTE = '/dsh-openers/openers'

/** The launch route (R01.13). */
export const OPEN_ROUTE = '/dsh-openers/open'

/** The open-config route (R01.24); the Host owns the path. */
export const OPEN_CONFIG_ROUTE = '/dsh-openers/open-config'

/** The opener icon route (R01.12). */
export const ICON_ROUTE = '/dsh-openers/icon'

/** The add/edit form's icon preview route (R01.12). */
export const ICON_PREVIEW_ROUTE = '/dsh-openers/icon-preview'

/**
 * Build the Host URL for one opener's icon through the fixed chain (R01.12).
 * The Client renders this source for every opener; a 404 or a failed load
 * falls back to the generic glyph, never a broken image.
 *
 * The config revision rides along as a query parameter so the URL changes
 * whenever the config does. Without it an already-mounted `<img>` keeps the
 * same `src` across an icon edit, React reuses that element, and no new request
 * is made — so the button keeps showing the old icon until the page reloads.
 * @param openerId - the opener's stable id.
 * @param revision - the config revision the Client is currently showing.
 * @returns the same-origin URL the browser requests.
 */
export function openerIconUrl(openerId: string, revision: number): string {
  return `${ICON_ROUTE}/${encodeURIComponent(openerId)}?v=${revision}`
}

/**
 * Build the add/edit form's preview URL for the current `exe` and `icon` inputs
 * (R01.12). Both values are passed through like a saved opener; the Host
 * validates them and answers 404 when they do not describe a readable icon.
 * @param exe - the trimmed executable path from the form.
 * @param icon - the trimmed custom icon path, or null when the field is blank.
 * @returns the same-origin preview URL.
 */
export function iconPreviewUrl(exe: string, icon: string | null): string {
  const params = new URLSearchParams({ exe })
  if (icon !== null && icon !== '') params.set('icon', icon)
  return `${ICON_PREVIEW_ROUTE}?${params.toString()}`
}

/** One opener draft as the form submits it; the revision travels beside it. */
export interface OpenerInput {
  readonly name: string
  readonly exe: string
  readonly args: readonly string[]
  readonly icon: string | null
  readonly enabled: boolean
}

/** The answer to one opener create or edit. */
export interface OpenerWriteResponse {
  readonly opener: OpenerView
  readonly revision: number
  /**
   * Set when the Host saved an opener whose launch form ignores its argument
   * template (R03.5): a macOS `.app` bundle started through `open -a`. The save
   * still succeeded; this flag lets the Client say the template will not be used.
   */
  readonly argsIgnored?: boolean
}

/** A failed Host request, already decoded from the wire error shape. */
export class ApiError extends Error {
  /** HTTP status the Host answered with. */
  readonly status: number
  /** Host error code, such as `opener-disabled` or `revision-conflict`. */
  readonly code: string
  /** Optional structured detail, such as the stored revision or the config path. */
  readonly details: unknown

  /**
   * @param status - HTTP status.
   * @param code - Host error code.
   * @param message - readable Host message.
   * @param details - optional structured detail from the wire body.
   */
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

/**
 * Turn a non-OK response into an `ApiError`, keeping its code, message, and details.
 * @param response - failed response.
 * @param route - route used for the fallback message.
 * @returns the decoded error.
 */
async function failureOf(response: Response, route: string): Promise<ApiError> {
  let code = 'request-failed'
  let message = `${route} answered HTTP ${response.status}`
  let details: unknown
  try {
    const body = (await response.json()) as { code?: unknown; message?: unknown; details?: unknown }
    if (typeof body === 'object' && body !== null) {
      if (typeof body.code === 'string' && body.code !== '') code = body.code
      if (typeof body.message === 'string' && body.message !== '') message = body.message
      if ('details' in body) details = body.details
    }
  } catch {
    // A non-JSON failure keeps the status line.
  }
  return new ApiError(response.status, code, message, details)
}

/**
 * Read the live config view from the Host (R01.17).
 * @param signal - aborts the request when the calling component unmounts.
 * @returns the config view.
 */
export async function fetchConfig(signal?: AbortSignal): Promise<ConfigView> {
  const response = await fetch(CONFIG_ROUTE, {
    credentials: 'same-origin',
    cache: 'no-store',
    signal,
  })
  if (!response.ok) throw await failureOf(response, CONFIG_ROUTE)
  return (await response.json()) as ConfigView
}

/**
 * Store the complete four-entry display-mode object at the revision it was read.
 * The Host answers the new view (revision + 1) or a `revision-conflict` 409.
 * @param revision - the revision the caller last read.
 * @param entries - the complete entry display modes.
 * @returns the view the Host adopted.
 */
export async function putEntries(revision: number, entries: Entries): Promise<ConfigView> {
  const response = await fetch(ENTRIES_ROUTE, {
    method: 'PUT',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ revision, entries }),
  })
  if (!response.ok) throw await failureOf(response, ENTRIES_ROUTE)
  return (await response.json()) as ConfigView
}

/**
 * Store the complete opener order at the revision it was read. The Host
 * answers the full new view (revision + 1) or a `revision-conflict` 409.
 * @param revision - the revision the caller last read.
 * @param ids - every current opener id, in the requested order.
 * @returns the view the Host adopted.
 */
export async function putOrder(revision: number, ids: readonly string[]): Promise<ConfigView> {
  const response = await fetch(ORDER_ROUTE, {
    method: 'PUT',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ revision, ids }),
  })
  if (!response.ok) throw await failureOf(response, ORDER_ROUTE)
  return (await response.json()) as ConfigView
}

/**
 * Toggle one opener's enabled flag at the revision it was read (R01.6).
 * The Host answers the full new view (revision + 1) or a 409/404.
 * @param openerId - the opener's stable id.
 * @param revision - the revision the caller last read.
 * @param enabled - the requested flag.
 * @returns the view the Host adopted.
 */
export async function putEnabled(openerId: string, revision: number, enabled: boolean): Promise<ConfigView> {
  const route = `${OPENERS_ROUTE}/${encodeURIComponent(openerId)}/enabled`
  const response = await fetch(route, {
    method: 'PUT',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ revision, enabled }),
  })
  if (!response.ok) throw await failureOf(response, route)
  return (await response.json()) as ConfigView
}

/**
 * Ask the Host to launch one configured opener on a workspace directory.
 * Only the opener id and the path cross the wire; the Host owns exe and args.
 * @param openerId - id of the configured opener.
 * @param directory - absolute workspace directory.
 */
export async function openWorkspace(openerId: string, directory: string): Promise<void> {
  const response = await fetch(OPEN_ROUTE, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ openerId, path: directory }),
  })
  if (!response.ok) throw await failureOf(response, OPEN_ROUTE)
}

/**
 * Ask the Host to open the folder that holds the fixed config file (R01.24,
 * R02.7). No path crosses the wire: the Host opens the directory it owns.
 * @returns settles when the Host accepted the request.
 */
export async function openConfigFile(): Promise<void> {
  const response = await fetch(OPEN_CONFIG_ROUTE, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!response.ok) throw await failureOf(response, OPEN_CONFIG_ROUTE)
}

/**
 * Create one opener at the revision the form read (R01.16).
 * @param revision - the revision the caller last read.
 * @param input - the validated form fields.
 * @returns the stored opener and the new revision.
 */
export async function postOpener(revision: number, input: OpenerInput): Promise<OpenerWriteResponse> {
  const response = await fetch(OPENERS_ROUTE, {
    method: 'POST',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ revision, ...input }),
  })
  if (!response.ok) throw await failureOf(response, OPENERS_ROUTE)
  return (await response.json()) as OpenerWriteResponse
}

/**
 * Edit one opener in place at the revision the form read (R01.16).
 * @param openerId - the opener's stable id.
 * @param revision - the revision the caller last read.
 * @param input - the validated form fields.
 * @returns the stored opener and the new revision.
 */
export async function putOpener(openerId: string, revision: number, input: OpenerInput): Promise<OpenerWriteResponse> {
  const route = `${OPENERS_ROUTE}/${encodeURIComponent(openerId)}`
  const response = await fetch(route, {
    method: 'PUT',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ revision, ...input }),
  })
  if (!response.ok) throw await failureOf(response, route)
  return (await response.json()) as OpenerWriteResponse
}

/**
 * Delete one opener at the revision the caller read (R01.16).
 * @param openerId - the opener's stable id.
 * @param revision - the revision the caller last read.
 * @returns the new revision.
 */
export async function deleteOpener(openerId: string, revision: number): Promise<{ revision: number }> {
  const route = `${OPENERS_ROUTE}/${encodeURIComponent(openerId)}`
  const response = await fetch(route, {
    method: 'DELETE',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ revision }),
  })
  if (!response.ok) throw await failureOf(response, route)
  return (await response.json()) as { revision: number }
}
