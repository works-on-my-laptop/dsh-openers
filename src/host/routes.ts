/**
 * Host routes for dsh-openers (R01.16, R01.18). Every route asks the
 * composition's `connection` trust fence first, answers JSON under the unified
 * `{code, message, details?}` error shape, and reads the config from disk on
 * every request (R01.17).
 *
 * The open route is the security boundary: it accepts only `openerId` and a
 * workspace directory, resolves the executable and arguments from the config
 * document, validates the directory, and hands an argument array to the
 * platform launcher. A client can never send a command or arguments.
 *
 * The entries route writes only the four display modes. The body carries the
 * revision the client read; the repository refuses a stale one and serializes
 * every write, so two tabs cannot silently overwrite each other.
 */
import { dirname } from 'node:path'
import { isApplicationBundle } from '../shared/application-bundle'
import { buildArgv } from '../shared/args'
import type { ConfigDocument, Opener } from '../shared/config'
import { unquotePath } from '../shared/path-text'
import {
  ConfigViewSchema,
  EnabledBodySchema,
  EntriesBodySchema,
  OpenerDeleteBodySchema,
  OpenerWriteBodySchema,
  OrderBodySchema,
} from '../shared/schema'
import {
  type ConfigFailure,
  type ConfigFileSystem,
  type ConfigRepository,
  createConfigRepository,
  type MutationProposal,
  type MutationRejection,
  type MutationResult,
  messageOf,
  type RevisionConflict,
} from './config-repository'
import { createIconCache } from './icon-cache'
import {
  createIconResolver,
  type IconFailureReason,
  type IconFileSystem,
  type IconImage,
  type IconResolver,
  isExeIconPath,
} from './icons'
import { generateOpenerId, isAcceptedIconExtension, type OpenerDraft, validateOpenerDraft } from './openers'
import { resolveIconCacheDir } from './paths'
import { type Platform, PlatformUnsupportedError } from './platform'

/** `GET /dsh-openers/config` (interface table, R01.18). */
export const CONFIG_ROUTE = '/dsh-openers/config'

/** `PUT /dsh-openers/entries` (R01.16). */
export const ENTRIES_ROUTE = '/dsh-openers/entries'

/** `PUT /dsh-openers/order`: the complete opener order (R01.2, R01.16). */
export const ORDER_ROUTE = '/dsh-openers/order'

/**
 * `POST /dsh-openers/openers` and, as a prefix, the item routes
 * `PUT|DELETE /dsh-openers/openers/:id` plus
 * `PUT /dsh-openers/openers/:id/enabled` (R01.6, R01.8, R01.9, R01.16). The
 * item path is read from the request target because the web server only
 * matches exact paths and literal prefixes.
 */
export const OPENERS_ROUTE = '/dsh-openers/openers'

/** `POST /dsh-openers/open` (R01.13). */
export const OPEN_ROUTE = '/dsh-openers/open'

/**
 * `POST /dsh-openers/open-config` (R01.24, R02.7). It takes no path from the
 * client: the handler opens the folder that holds this mount's fixed config
 * path.
 */
export const OPEN_CONFIG_ROUTE = '/dsh-openers/open-config'

/**
 * `GET /dsh-openers/icon/:id` (R01.12). A prefix route: the opener id is read
 * from the request target, exactly like the opener item routes. The
 * `icon-preview` route is a sibling exact path, not a child.
 */
export const ICON_ROUTE = '/dsh-openers/icon'

/**
 * `GET /dsh-openers/icon-preview` (R01.12): the add/edit form's preview of the
 * current `exe` and `icon` inputs. The query parameters go through the same
 * validation, security headers, and icon chain as a saved opener.
 */
export const ICON_PREVIEW_ROUTE = '/dsh-openers/icon-preview'

/** Request bodies are tiny JSON objects; anything past 256 KiB is hostile. */
export const MAX_BODY_BYTES = 256 * 1024

/** What `mount` needs; tests inject all of it. */
export interface MountDeps {
  /** Absolute path of `settings.json` (R01.1). */
  readonly configPath: string
  /** Platform implementation used for path checks and launch (R01.20). */
  readonly platform: Platform
  /** Filesystem seam for the atomic write path; tests replace it (R01.16). */
  readonly fileSystem?: Partial<ConfigFileSystem>
  /** Byte reader for configured icons; tests replace it to make a read fail (R01.12). */
  readonly iconFileSystem?: IconFileSystem
  /** Directory holding extracted exe icons; defaults to `$DSH_HOME/cache/dsh-openers/icons` (R01.12). */
  readonly iconCacheDirectory?: string
}

/**
 * Register the plugin's Host routes on a context. Every registration goes
 * through `ctx.effect`, so unloading removes the routes.
 * @param ctx - Host plugin context.
 * @param deps - config path, platform implementation, and optional filesystem seam.
 */
export function mount(ctx: DshHost.Context, deps: MountDeps): void {
  const repository = createConfigRepository({
    configPath: deps.configPath,
    platform: deps.platform,
    ...(deps.fileSystem === undefined ? {} : { fileSystem: deps.fileSystem }),
  })
  const iconCache = createIconCache({ directory: deps.iconCacheDirectory ?? resolveIconCacheDir() })
  const resolveIcon = createIconResolver({
    iconCache,
    extractProgramIcon: (launchable) => deps.platform.extractProgramIcon(launchable),
    ...(deps.iconFileSystem === undefined ? {} : { fileSystem: deps.iconFileSystem }),
  })

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: CONFIG_ROUTE,
        handler: (req, res) => handleConfig(ctx, repository, req, res),
      }),
    `dsh-openers: GET ${CONFIG_ROUTE}`,
  )

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: ENTRIES_ROUTE,
        handler: (req, res) => handleEntries(ctx, repository, req, res),
      }),
    `dsh-openers: PUT ${ENTRIES_ROUTE}`,
  )

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: ORDER_ROUTE,
        handler: (req, res) => handleOrder(ctx, repository, req, res),
      }),
    `dsh-openers: PUT ${ORDER_ROUTE}`,
  )

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: OPENERS_ROUTE,
        handler: (req, res) => handleOpeners(ctx, repository, deps.platform, req, res),
      }),
    `dsh-openers: POST ${OPENERS_ROUTE}, PUT|DELETE ${OPENERS_ROUTE}/:id`,
  )

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: OPEN_ROUTE,
        handler: (req, res) => handleOpen(ctx, deps.platform, repository, req, res),
      }),
    `dsh-openers: POST ${OPEN_ROUTE}`,
  )

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: OPEN_CONFIG_ROUTE,
        handler: (req, res) => handleOpenConfig(ctx, deps.platform, deps.configPath, req, res),
      }),
    `dsh-openers: POST ${OPEN_CONFIG_ROUTE}`,
  )

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'exact',
        path: ICON_PREVIEW_ROUTE,
        handler: (req, res) => handleIconPreview(ctx, deps, resolveIcon, req, res),
      }),
    `dsh-openers: GET ${ICON_PREVIEW_ROUTE}`,
  )

  ctx.effect(
    () =>
      ctx.webServer.register({
        kind: 'prefix',
        path: ICON_ROUTE,
        handler: (req, res) => handleIcon(ctx, deps.platform, repository, resolveIcon, req, res),
      }),
    `dsh-openers: GET ${ICON_ROUTE}/<id>`,
  )
}

/**
 * Answer `GET /dsh-openers/config` with the live view.
 * @param ctx - Host plugin context (trust fence).
 * @param repository - config reader.
 * @param req - request.
 * @param res - response.
 */
async function handleConfig(
  ctx: DshHost.Context,
  repository: ConfigRepository,
  req: DshHostRequest,
  res: DshHostResponse,
): Promise<void> {
  if (rejected(ctx, req, res)) return
  if (req.method !== 'GET') {
    sendMethodNotAllowed(res, 'GET')
    return
  }
  const result = repository.read()
  if (!result.ok) {
    sendError(res, 500, result.code, result.message, result.details)
    return
  }
  sendJson(res, 200, ConfigViewSchema.parse(result.view))
}

/**
 * Answer `PUT /dsh-openers/entries` by storing the complete four-entry object.
 * @param ctx - Host plugin context (trust fence).
 * @param repository - config reader/writer.
 * @param req - request.
 * @param res - response.
 */
async function handleEntries(
  ctx: DshHost.Context,
  repository: ConfigRepository,
  req: DshHostRequest,
  res: DshHostResponse,
): Promise<void> {
  const text = await readJsonRequest(ctx, req, res, 'PUT')
  if (text === null) return

  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    sendError(res, 400, 'invalid-body', 'request body must be JSON')
    return
  }
  const parsed = EntriesBodySchema.safeParse(body)
  if (!parsed.success) {
    sendError(
      res,
      400,
      'invalid-entries',
      'request body must be {"revision": <non-negative integer>, "entries": {"headerButton", "heroButton", "sessionHeader", "workspaceRow"}} with modes hidden, menu, or flat',
      parsed.error.issues,
    )
    return
  }

  const result = await repository.saveEntries(parsed.data.entries, parsed.data.revision)
  if (!result.ok) {
    if (result.code === 'revision-conflict') {
      sendError(res, 409, result.code, result.message, result.details)
      return
    }
    sendError(res, 500, result.code, result.message, result.details)
    return
  }
  sendJson(res, 200, ConfigViewSchema.parse(result.view))
}

/**
 * Answer `PUT /dsh-openers/order` by storing the complete opener order
 * (R01.2, R01.16). The ids must be exactly the stored opener id set: same
 * length, no duplicates, every id known. The comparison runs inside
 * `repository.mutate`, so it sees the document it is about to replace.
 * @param ctx - Host plugin context (trust fence).
 * @param repository - config reader/writer.
 * @param req - request.
 * @param res - response.
 */
async function handleOrder(
  ctx: DshHost.Context,
  repository: ConfigRepository,
  req: DshHostRequest,
  res: DshHostResponse,
): Promise<void> {
  const text = await readJsonRequest(ctx, req, res, 'PUT')
  if (text === null) return

  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    sendError(res, 400, 'invalid-body', 'request body must be JSON')
    return
  }
  const parsed = OrderBodySchema.safeParse(body)
  if (!parsed.success) {
    sendError(res, 400, 'invalid-body', ORDER_BODY_MESSAGE, parsed.error.issues)
    return
  }
  const rawIds = parsed.data.ids
  if (!Array.isArray(rawIds) || rawIds.some((id) => typeof id !== 'string')) {
    sendError(res, 400, 'invalid-order', 'order ids must be an array of strings')
    return
  }
  const ids = rawIds as readonly string[]

  const result = await repository.mutate(parsed.data.revision, (document) => proposeOrder(document, ids))
  if (!result.ok) {
    sendMutationFailure(res, result)
    return
  }
  sendJson(res, 200, ConfigViewSchema.parse(result.view))
}

/** The order request body rule, repeated in its 400. */
const ORDER_BODY_MESSAGE = 'request body must be {"revision": <non-negative integer>, "ids": [<opener ids>]}'

/**
 * Build the reordered opener list, or reject an order that is not exactly the
 * stored id set (R01.2). Runs inside the write queue.
 * @param document - the stored document the write will replace.
 * @param ids - the complete requested order.
 * @returns the next opener list, or an `invalid-order` rejection.
 */
function proposeOrder(document: ConfigDocument, ids: readonly string[]): MutationProposal<void> {
  const seen = new Set<string>()
  for (const id of ids) {
    if (seen.has(id)) {
      return { ok: false, code: 'invalid-order', message: `the order repeats the opener id "${id}"` }
    }
    seen.add(id)
  }
  if (ids.length !== document.openers.length) {
    return {
      ok: false,
      code: 'invalid-order',
      message: `the order must list exactly ${document.openers.length} opener ids, not ${ids.length}`,
    }
  }
  const byId = new Map(document.openers.map((opener) => [opener.id, opener]))
  const openers: Opener[] = []
  for (const id of ids) {
    const opener = byId.get(id)
    if (opener === undefined) {
      return { ok: false, code: 'invalid-order', message: `the order references no opener with id "${id}"` }
    }
    openers.push(opener)
  }
  return { ok: true, openers, value: undefined }
}

/**
 * Answer the opener write routes: create on the collection, edit and delete on
 * one item (R01.8, R01.9, R01.16). Validation, id generation, and the name
 * uniqueness check all run inside `repository.mutate`, so they see the stored
 * document and serialize with every other writer.
 * @param ctx - Host plugin context (trust fence).
 * @param repository - config reader/writer.
 * @param platform - platform path checks.
 * @param req - request.
 * @param res - response.
 */
async function handleOpeners(
  ctx: DshHost.Context,
  repository: ConfigRepository,
  platform: Platform,
  req: DshHostRequest,
  res: DshHostResponse,
): Promise<void> {
  const target = parseOpenersTarget(req.url)
  if (target === undefined) {
    if (rejected(ctx, req, res)) return
    sendError(res, 404, 'route-not-found', 'no opener route matches the request path')
    return
  }

  if (target.kind === 'collection') {
    const text = await readJsonRequest(ctx, req, res, 'POST')
    if (text === null) return
    const body = parseOpenerWriteBody(text)
    if (body === undefined) {
      sendError(res, 400, 'invalid-body', OPENER_WRITE_BODY_MESSAGE)
      return
    }
    const result = await repository.mutate(body.revision, (document) => {
      const validated = validateOpenerDraft(body.draft, { openers: document.openers, platform })
      if (!validated.ok) return validated
      const id = generateOpenerId(
        validated.opener.name,
        document.openers.map((opener) => opener.id),
      )
      const opener: Opener = { id, ...validated.opener }
      return { ok: true, openers: [...document.openers, opener], value: opener }
    })
    sendOpenerMutation(res, result, 201, platform)
    return
  }

  if (target.kind === 'enabled') {
    const text = await readJsonRequest(ctx, req, res, 'PUT')
    if (text === null) return
    const body = parseEnabledBody(text)
    if (body === undefined) {
      sendError(res, 400, 'invalid-body', ENABLED_BODY_MESSAGE)
      return
    }
    const result = await repository.mutate(body.revision, (document) => {
      if (!document.openers.some((opener) => opener.id === target.id)) return openerNotFound(target.id)
      return {
        ok: true,
        openers: document.openers.map((opener) =>
          opener.id === target.id ? { ...opener, enabled: body.enabled } : opener,
        ),
        value: undefined,
      }
    })
    if (!result.ok) {
      sendMutationFailure(res, result)
      return
    }
    sendJson(res, 200, ConfigViewSchema.parse(result.view))
    return
  }

  const text = await readJsonRequest(ctx, req, res, ['PUT', 'DELETE'])
  if (text === null) return
  const id = target.id
  if (req.method === 'PUT') {
    const body = parseOpenerWriteBody(text)
    if (body === undefined) {
      sendError(res, 400, 'invalid-body', OPENER_WRITE_BODY_MESSAGE)
      return
    }
    const result = await repository.mutate(body.revision, (document) => {
      const existing = document.openers.find((opener) => opener.id === id)
      if (existing === undefined) return openerNotFound(id)
      const validated = validateOpenerDraft(body.draft, { openers: document.openers, editingId: id, platform })
      if (!validated.ok) return validated
      const opener: Opener = { id, ...validated.opener }
      return {
        ok: true,
        openers: document.openers.map((candidate) => (candidate.id === id ? opener : candidate)),
        value: opener,
      }
    })
    sendOpenerMutation(res, result, 200, platform)
    return
  }

  const body = parseRevisionBody(text)
  if (body === undefined) {
    sendError(res, 400, 'invalid-body', 'request body must be {"revision": <non-negative integer>}')
    return
  }
  const result = await repository.mutate(body.revision, (document) => {
    if (!document.openers.some((opener) => opener.id === id)) return openerNotFound(id)
    return {
      ok: true,
      openers: document.openers.filter((opener) => opener.id !== id),
      value: undefined,
    }
  })
  if (!result.ok) {
    sendMutationFailure(res, result)
    return
  }
  sendJson(res, 200, { revision: result.view.revision })
}

/** Answer one successful opener create or edit, and its domain failures. */
function sendOpenerMutation(
  res: DshHostResponse,
  result: MutationResult<Opener>,
  status: number,
  platform: Platform,
): void {
  if (!result.ok) {
    sendMutationFailure(res, result)
    return
  }
  const opener = result.view.openers.find((candidate) => candidate.id === result.value.id)
  if (opener === undefined) {
    sendError(res, 500, 'config-invalid', 'the written opener is missing from the adopted view')
    return
  }
  // R03.5: a macOS bundle is launched through `open -a`, which forwards the
  // workspace but not the argument template. The save still succeeds; the
  // marker is what lets the Client show that the template will not be used.
  const argsIgnored = ignoresArgumentTemplate(platform, opener)
  sendJson(res, status, {
    opener,
    revision: result.view.revision,
    ...(argsIgnored ? { argsIgnored: true } : {}),
  })
}

/**
 * Whether one saved opener's argument template is ignored by its launch form
 * (R03.5): only a macOS application bundle is handed to `open -a`, and only a
 * non-empty template is worth warning about.
 * @param platform - the platform that will launch this opener.
 * @param opener - the opener that was just stored.
 * @returns whether the write answer should carry `argsIgnored: true`.
 */
function ignoresArgumentTemplate(platform: Platform, opener: Opener): boolean {
  return (
    platform.kind === 'darwin' &&
    opener.args.length > 0 &&
    isApplicationBundle(opener.exe) &&
    platform.isDirectory(opener.exe)
  )
}

/** One `opener-not-found` domain rejection for an unknown id. */
function openerNotFound(id: string): MutationRejection {
  return { ok: false, code: 'opener-not-found', message: `no opener with id "${id}"` }
}

/** Map a mutation failure to its HTTP status and wire error. */
function sendMutationFailure(res: DshHostResponse, result: ConfigFailure | RevisionConflict | MutationRejection): void {
  const status =
    result.code === 'revision-conflict'
      ? 409
      : result.code === 'invalid-opener' || result.code === 'invalid-order'
        ? 400
        : result.code === 'opener-not-found'
          ? 404
          : 500
  sendError(res, status, result.code, result.message, result.details)
}

/** A request target below the openers collection. */
type OpenersTarget =
  | { readonly kind: 'collection' }
  | { readonly kind: 'item'; readonly id: string }
  | { readonly kind: 'enabled'; readonly id: string }

/**
 * Read the opener resource a request targets from its URL.
 * @param url - request target, with or without a query string.
 * @returns the collection, one item, one item's enabled flag, or undefined for an unrelated path.
 */
function parseOpenersTarget(url: string | undefined): OpenersTarget | undefined {
  const pathname = (url ?? '').split('?', 1)[0] ?? ''
  if (pathname === OPENERS_ROUTE) return { kind: 'collection' }
  const prefix = `${OPENERS_ROUTE}/`
  if (!pathname.startsWith(prefix)) return undefined
  const segments = pathname.slice(prefix.length).split('/')
  const rawId = segments[0] ?? ''
  if (rawId === '') return undefined
  let id: string
  try {
    id = decodeURIComponent(rawId)
  } catch {
    return undefined
  }
  if (segments.length === 1) return { kind: 'item', id }
  if (segments.length === 2 && segments[1] === 'enabled') return { kind: 'enabled', id }
  return undefined
}

/** The enabled request body rule, repeated in its 400. */
const ENABLED_BODY_MESSAGE = 'request body must be {"revision": <non-negative integer>, "enabled": <boolean>}'

/**
 * Parse an enabled-toggle body (R01.6, R01.16).
 * @param text - request body text.
 * @returns the revision and the requested flag, or undefined when the body shape is wrong.
 */
function parseEnabledBody(text: string): { readonly revision: number; readonly enabled: boolean } | undefined {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return undefined
  }
  const parsed = EnabledBodySchema.safeParse(body)
  return parsed.success ? { revision: parsed.data.revision, enabled: parsed.data.enabled } : undefined
}

/** The create/edit request body rule, repeated in every 400 for this route. */
const OPENER_WRITE_BODY_MESSAGE =
  'request body must be {"revision": <non-negative integer>, "name", "exe", "args", "icon", "enabled"}'

/**
 * Parse and shape-check a create/edit body. Field contents stay `unknown`
 * here so the field validator can name exactly what is wrong (R01.10).
 * @param text - request body text.
 * @returns the revision and raw draft, or undefined when the body shape is wrong.
 */
function parseOpenerWriteBody(text: string): { readonly revision: number; readonly draft: OpenerDraft } | undefined {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return undefined
  }
  const parsed = OpenerWriteBodySchema.safeParse(body)
  if (!parsed.success) return undefined
  return {
    revision: parsed.data.revision,
    draft: {
      name: parsed.data.name,
      exe: parsed.data.exe,
      args: parsed.data.args,
      icon: parsed.data.icon,
      enabled: parsed.data.enabled,
    },
  }
}

/**
 * Parse a delete body.
 * @param text - request body text.
 * @returns the revision, or undefined when the body shape is wrong.
 */
function parseRevisionBody(text: string): { readonly revision: number } | undefined {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return undefined
  }
  const parsed = OpenerDeleteBodySchema.safeParse(body)
  return parsed.success ? { revision: parsed.data.revision } : undefined
}

/**
 * Answer `POST /dsh-openers/open` by resolving the opener and launching it.
 * @param ctx - Host plugin context (trust fence).
 * @param platform - platform implementation.
 * @param repository - config reader.
 * @param req - request.
 * @param res - response.
 */
async function handleOpen(
  ctx: DshHost.Context,
  platform: Platform,
  repository: ConfigRepository,
  req: DshHostRequest,
  res: DshHostResponse,
): Promise<void> {
  const text = await readJsonRequest(ctx, req, res, 'POST')
  if (text === null) return

  const body = parseOpenBody(text)
  if (body === null) {
    sendError(
      res,
      400,
      'invalid-body',
      'request body must be JSON with exactly the string fields "openerId" and "path"',
    )
    return
  }

  const result = repository.read()
  if (!result.ok) {
    sendError(res, 500, result.code, result.message, result.details)
    return
  }
  const opener = result.view.openers.find((candidate) => candidate.id === body.openerId)
  if (opener === undefined) {
    sendError(res, 404, 'opener-not-found', `no opener with id "${body.openerId}"`, { openerId: body.openerId })
    return
  }
  if (!opener.enabled) {
    sendError(res, 400, 'opener-disabled', `opener "${opener.id}" is disabled`, { openerId: opener.id })
    return
  }
  if (!opener.available) {
    sendError(
      res,
      404,
      'opener-unavailable',
      `opener "${opener.id}" cannot be launched on this platform: ${opener.exe}`,
      {
        openerId: opener.id,
        exe: opener.exe,
      },
    )
    return
  }
  if (body.path === '' || !platform.isAbsolute(body.path)) {
    sendError(res, 400, 'path-not-absolute', 'path must be an absolute directory path', { path: body.path })
    return
  }
  if (!platform.isDirectory(body.path)) {
    sendError(res, 404, 'path-not-found', `directory does not exist: ${body.path}`, { path: body.path })
    return
  }

  try {
    await platform.launch(opener.exe, buildArgv(opener.args, body.path), body.path)
  } catch (error) {
    if (error instanceof PlatformUnsupportedError) {
      sendError(res, 501, 'unsupported', error.message, { reason: error.message })
      return
    }
    const reason = messageOf(error)
    sendError(res, 502, 'launch-failed', `could not launch opener "${opener.id}": ${reason}`, {
      openerId: opener.id,
      exe: opener.exe,
      path: body.path,
      reason,
    })
    return
  }
  sendJson(res, 200, { opened: true })
}

/**
 * Answer `POST /dsh-openers/open-config` by opening the folder that holds the
 * fixed config path (R01.24, R02.7). There is no body contract: any
 * client-supplied path is ignored because the path comes from the composition,
 * never from the browser (R01.18). The folder is reported missing before the
 * platform is asked to open it; `settings.json` itself need not exist yet.
 * @param ctx - Host plugin context (trust fence).
 * @param platform - platform implementation.
 * @param configPath - the fixed `settings.json` path this mount owns.
 * @param req - request.
 * @param res - response.
 */
async function handleOpenConfig(
  ctx: DshHost.Context,
  platform: Platform,
  configPath: string,
  req: DshHostRequest,
  res: DshHostResponse,
): Promise<void> {
  if (rejected(ctx, req, res)) return
  if (req.method !== 'POST') {
    sendMethodNotAllowed(res, 'POST')
    return
  }
  // The route takes no body; drain one if present so the refusal/answer is
  // readable instead of leaving the request half-read.
  req.resume?.()

  const directory = dirname(configPath)
  if (!platform.isDirectory(directory)) {
    sendError(res, 404, 'config-not-found', `the opener config folder does not exist: ${directory}`, {
      configPath,
      directory,
    })
    return
  }

  try {
    await platform.openConfig(directory)
  } catch (error) {
    if (error instanceof PlatformUnsupportedError) {
      sendError(res, 501, 'unsupported', error.message, { reason: error.message })
      return
    }
    const reason = messageOf(error)
    sendError(res, 502, 'open-config-failed', `could not open the opener config folder at ${directory}: ${reason}`, {
      configPath,
      directory,
      reason,
    })
    return
  }
  sendJson(res, 200, { opened: true })
}

/**
 * Answer `GET /dsh-openers/icon/:id` with the opener's icon through the fixed
 * chain — configured custom icon (served image or extracted program icon),
 * then the opener's own program icon (R01.12, R02.11, R03.11). When neither
 * source yields bytes the route answers 404 and the Client keeps its generic
 * glyph. The one exception is a `.exe` icon source on a non-Windows platform
 * (R03.12): that is "no icon configured", so the route answers 204 instead of a
 * 404 the Client could only turn into the same glyph. SVG responses cannot run
 * script: they carry `script-src 'none'` and `nosniff`, because the browser
 * opens the bytes as an image document.
 * @param ctx - Host plugin context (trust fence).
 * @param platform - platform kind, needed for the `.exe` icon rule (R03.12).
 * @param repository - config reader.
 * @param resolveIcon - the configured icon chain.
 * @param req - request.
 * @param res - response.
 */
async function handleIcon(
  ctx: DshHost.Context,
  platform: Platform,
  repository: ConfigRepository,
  resolveIcon: IconResolver,
  req: DshHostRequest,
  res: DshHostResponse,
): Promise<void> {
  if (rejected(ctx, req, res)) return
  if (req.method !== 'GET') {
    sendMethodNotAllowed(res, 'GET')
    return
  }
  const id = parseIconId(req.url)
  if (id === undefined) {
    sendError(res, 404, 'route-not-found', 'no opener icon route matches the request path')
    return
  }

  const result = repository.read()
  if (!result.ok) {
    sendError(res, 500, result.code, result.message, result.details)
    return
  }
  const opener = result.view.openers.find((candidate) => candidate.id === id)
  if (opener === undefined) {
    sendError(res, 404, 'opener-not-found', `no opener with id "${id}"`)
    return
  }

  // R03.12: a `.exe` icon source only means something on Windows. Elsewhere it
  // counts as no icon at all, so the chain still falls through to the program
  // icon; only when that yields nothing either does the route answer 204 instead
  // of 404, because the Client points every row at this route unconditionally.
  const ignoresExeIcon = platform.kind !== 'windows' && isExeIconPath(opener.icon)
  const icon = await resolveIcon(ignoresExeIcon ? { icon: null, exe: opener.exe } : opener)
  if (!icon.ok) {
    if (ignoresExeIcon) {
      sendNoContent(res)
      return
    }
    sendError(res, 404, icon.reason, iconMessage(icon.reason, opener.id))
    return
  }
  sendIconImage(res, icon.image)
}

/**
 * Answer `GET /dsh-openers/icon-preview?exe=…&icon=…` for the add/edit form
 * (R01.12). Both parameters are interpreted like a saved opener: one matching
 * pair of quotes and surrounding whitespace are stripped, the exe must be an
 * absolute existing target this platform can launch, and a non-empty icon must
 * be an absolute existing file with an accepted icon extension (served image,
 * `.ico`, or `.exe`), so the route never reflects arbitrary file bytes. A
 * `.exe` icon source on a non-Windows host counts as no icon, exactly as on the
 * saved-opener route (R03.12), so the chain falls back to the program icon.
 * After validation the same icon chain, security headers, and cache apply.
 * @param ctx - Host plugin context (trust fence).
 * @param deps - platform path checks.
 * @param resolveIcon - the configured icon chain.
 * @param req - request.
 * @param res - response.
 */
async function handleIconPreview(
  ctx: DshHost.Context,
  deps: MountDeps,
  resolveIcon: IconResolver,
  req: DshHostRequest,
  res: DshHostResponse,
): Promise<void> {
  if (rejected(ctx, req, res)) return
  if (req.method !== 'GET') {
    sendMethodNotAllowed(res, 'GET')
    return
  }

  const query = new URL(req.url ?? '', 'http://localhost').searchParams
  const exe = unquotePath(query.get('exe') ?? '')
  if (exe === '') {
    sendError(res, 404, 'exe-missing', 'the icon preview needs an absolute "exe" query parameter')
    return
  }
  if (!deps.platform.isAbsolute(exe)) {
    sendError(res, 404, 'exe-not-absolute', 'the "exe" query parameter must be an absolute path')
    return
  }
  // R03.3: ask the platform whether it can launch the target, not whether it is
  // a regular file. A macOS `.app` bundle is a directory and is launchable.
  if (!deps.platform.exists(exe)) {
    sendError(res, 404, 'exe-not-found', `the "exe" query parameter names no existing file: ${exe}`)
    return
  }
  if (!deps.platform.isLaunchable(exe)) {
    sendError(res, 404, 'exe-not-launchable', `the "exe" query parameter names no launchable target: ${exe}`)
    return
  }

  const rawIcon = unquotePath(query.get('icon') ?? '')
  let icon: string | null = null
  // R03.12: a `.exe` icon source only means something on Windows. Elsewhere it
  // is "no icon configured", exactly as on the saved-opener route, so the
  // chain still falls through to the program icon.
  const ignoresExeIcon = deps.platform.kind !== 'windows' && isExeIconPath(rawIcon)
  if (rawIcon !== '' && !ignoresExeIcon) {
    if (!deps.platform.isAbsolute(rawIcon)) {
      sendError(res, 404, 'icon-not-absolute', 'the "icon" query parameter must be an absolute path')
      return
    }
    if (!isAcceptedIconExtension(rawIcon)) {
      sendError(res, 404, 'icon-unsupported', 'the "icon" query parameter is not a supported icon file')
      return
    }
    if (!deps.platform.isFile(rawIcon)) {
      sendError(res, 404, 'icon-not-found', `the "icon" query parameter names no existing file: ${rawIcon}`)
      return
    }
    icon = rawIcon
  }

  const result = await resolveIcon({ icon, exe })
  if (!result.ok) {
    sendError(res, 404, result.reason, previewIconMessage(result.reason))
    return
  }
  sendIconImage(res, result.image)
}

/** Write one resolved icon with its media type, cache policy, and SVG hardening. */
function sendIconImage(res: DshHostResponse, image: IconImage): void {
  res.statusCode = 200
  res.setHeader('content-type', image.mediaType)
  res.setHeader('cache-control', 'no-store')
  if (image.mediaType === 'image/svg+xml') {
    res.setHeader('content-security-policy', "script-src 'none'")
    res.setHeader('x-content-type-options', 'nosniff')
  }
  res.end(image.bytes)
}

/**
 * Read the opener id out of an icon request target.
 * @param url - request target, with or without a query string.
 * @returns the decoded id, or undefined when the path names no single id.
 */
function parseIconId(url: string | undefined): string | undefined {
  const pathname = (url ?? '').split('?', 1)[0] ?? ''
  const prefix = `${ICON_ROUTE}/`
  if (!pathname.startsWith(prefix)) return undefined
  const rawId = pathname.slice(prefix.length)
  if (rawId === '' || rawId.includes('/')) return undefined
  try {
    return decodeURIComponent(rawId)
  } catch {
    return undefined
  }
}

/**
 * Name what is missing for one saved-opener icon 404, without leaking a filesystem error.
 * @param reason - why the icon could not be served.
 * @param id - the requested opener id.
 * @returns the wire message.
 */
function iconMessage(reason: IconFailureReason, id: string): string {
  if (reason === 'icon-not-configured') return `opener "${id}" has no icon`
  if (reason === 'icon-unsupported') return `the custom icon of opener "${id}" is not a supported icon file`
  return `the custom icon of opener "${id}" could not be read and no executable icon is available`
}

/**
 * Name what is missing for one preview 404.
 * @param reason - why the previewed icon could not be served.
 * @returns the wire message.
 */
function previewIconMessage(reason: IconFailureReason): string {
  if (reason === 'icon-not-configured') return 'the preview found no custom icon and no executable icon'
  if (reason === 'icon-unsupported') return 'the previewed custom icon is not a supported icon file'
  return 'the previewed custom icon could not be read and no executable icon is available'
}

/**
 * Answer an untrusted request; true when the fence already refused it.
 * @param ctx - Host plugin context.
 * @param req - request.
 * @param res - response.
 * @returns whether the request was rejected.
 */
function rejected(ctx: DshHost.Context, req: DshHostRequest, res: DshHostResponse): boolean {
  const rejection = ctx.connection.requestRejection(req)
  if (rejection === undefined) return false
  sendJson(res, rejection, {
    code: rejection === 401 ? 'unauthorized' : 'forbidden',
    message: 'request rejected by the connection trust fence',
  })
  return true
}

/** The request methods that carry a JSON write body. */
type WriteMethod = 'POST' | 'PUT' | 'DELETE'

/**
 * Enforce the JSON request rules shared by the write routes: trust fence,
 * method, JSON content type, and the 256 KiB body ceiling.
 * @param ctx - Host plugin context (trust fence).
 * @param req - request.
 * @param res - response.
 * @param method - the method(s) the route supports.
 * @returns the body text, or null when a response was already written.
 */
async function readJsonRequest(
  ctx: DshHost.Context,
  req: DshHostRequest,
  res: DshHostResponse,
  method: WriteMethod | readonly WriteMethod[],
): Promise<string | null> {
  if (rejected(ctx, req, res)) return null
  const allowed: readonly WriteMethod[] = typeof method === 'string' ? [method] : method
  if (req.method === undefined || !allowed.includes(req.method as WriteMethod)) {
    sendMethodNotAllowed(res, allowed.join(', '))
    return null
  }
  const essence = String(req.headers['content-type']).split(';', 1)[0]?.trim().toLowerCase()
  if (essence !== 'application/json') {
    sendError(res, 415, 'unsupported-media-type', 'content-type must be application/json')
    return null
  }

  let text: string | null
  try {
    text = await readBoundedBody(req)
  } catch {
    // The body could not be read; there is nothing precise left to answer.
    sendError(res, 400, 'invalid-body', 'request body unreadable')
    return null
  }
  if (text === null) {
    sendError(res, 413, 'payload-too-large', `request body must not exceed ${MAX_BODY_BYTES} bytes`)
    return null
  }
  return text
}

/** Write one JSON response; every route disables caching. */
function sendJson(res: DshHostResponse, status: number, body: unknown): void {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

/** Write one structured error, omitting `details` when there are none. */
function sendError(res: DshHostResponse, status: number, code: string, message: string, details?: unknown): void {
  sendJson(res, status, details === undefined ? { code, message } : { code, message, details })
}

/** 405 with the methods this route supports. */
function sendMethodNotAllowed(res: DshHostResponse, allow: string): void {
  res.setHeader('allow', allow)
  sendJson(res, 405, { code: 'method-not-allowed', message: `only ${allow} is supported` })
}

/**
 * Write one deliberate "there is no icon here, and that is not an error" answer
 * (R03.12). The client's `<img>` falls back to its generic glyph either way;
 * 204 keeps the icon route free of 404s for a configured-but-meaningless source.
 * @param res - response.
 */
function sendNoContent(res: DshHostResponse): void {
  res.statusCode = 204
  res.setHeader('cache-control', 'no-store')
  res.end()
}

/**
 * Collect a bounded request body as UTF-8 text; null past the ceiling.
 * @param req - request stream.
 * @returns the body text, or null when it is too large.
 */
async function readBoundedBody(req: DshHostRequest): Promise<string | null> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const bytes = Buffer.from(chunk)
    size += bytes.byteLength
    if (size > MAX_BODY_BYTES) {
      // Drain the remainder so the refusal is a readable response, not a cut socket.
      req.resume?.()
      return null
    }
    chunks.push(bytes)
  }
  return Buffer.concat(chunks, size).toString('utf8')
}

/** The two string fields the open route accepts, and nothing else. */
function parseOpenBody(text: string): { openerId: string; path: string } | null {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    // A non-JSON body is exactly the null case.
    return null
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null
  const record = body as Record<string, unknown>
  if (Object.keys(record).length !== 2 || !('openerId' in record) || !('path' in record)) return null
  return typeof record.openerId === 'string' && typeof record.path === 'string'
    ? { openerId: record.openerId, path: record.path }
    : null
}
