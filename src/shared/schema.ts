/**
 * Zod schemas for the persisted config document and the config wire view.
 * Host-only: the client consumes the wire shape as types from `./config`, so
 * zod never enters the browser bundle.
 */
import { z } from 'zod'
import { CONFIG_VERSION, DISPLAY_MODES, PLATFORM_KINDS } from './config'

/** One entry point's display mode. */
export const DisplayModeSchema = z.enum(DISPLAY_MODES)

/** The display mode of every entry point. */
export const EntriesSchema = z.object({
  headerButton: DisplayModeSchema,
  heroButton: DisplayModeSchema,
  sessionHeader: DisplayModeSchema,
  workspaceRow: DisplayModeSchema,
})

/** The complete four-entry object accepted by the entries write; unknown keys are rejected (R01.16). */
export const EntriesWriteSchema = z.strictObject({
  headerButton: DisplayModeSchema,
  heroButton: DisplayModeSchema,
  sessionHeader: DisplayModeSchema,
  workspaceRow: DisplayModeSchema,
})

/** The `PUT /dsh-openers/entries` body (R01.16): a complete object and the revision it was read at. */
export const EntriesBodySchema = z.strictObject({
  revision: z.number().int().nonnegative(),
  entries: EntriesWriteSchema,
})

/**
 * The `POST`/`PUT /dsh-openers/openers` body (R01.10). Only the revision is
 * typed here: every opener field is validated one at a time by the Host so the
 * Client can place the error beside that field. Unknown keys are rejected.
 */
export const OpenerWriteBodySchema = z.strictObject({
  revision: z.number().int().nonnegative(),
  name: z.unknown(),
  exe: z.unknown(),
  args: z.unknown(),
  icon: z.unknown(),
  enabled: z.unknown(),
})

/** The `DELETE /dsh-openers/openers/:id` body: the revision the caller read (R01.16). */
export const OpenerDeleteBodySchema = z.strictObject({
  revision: z.number().int().nonnegative(),
})

/**
 * The `PUT /dsh-openers/order` body (R01.2, R01.16): the revision the caller
 * read and the complete opener id order. The ids stay `unknown` here so the
 * route can reject a non-string or non-array value with `invalid-order` instead
 * of the generic body error.
 */
export const OrderBodySchema = z.strictObject({
  revision: z.number().int().nonnegative(),
  ids: z.unknown(),
})

/** The `PUT /dsh-openers/openers/:id/enabled` body (R01.6, R01.16). */
export const EnabledBodySchema = z.strictObject({
  revision: z.number().int().nonnegative(),
  enabled: z.boolean(),
})

/** One opener as stored in the config document (R01.2). */
export const OpenerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  exe: z.string().min(1),
  args: z.array(z.string()),
  icon: z.string().min(1).nullable(),
  enabled: z.boolean(),
})

/** The persisted config document (R01.2). Version is checked before this schema runs. */
export const ConfigDocumentSchema = z.object({
  version: z.literal(CONFIG_VERSION),
  revision: z.number().int().nonnegative(),
  openers: z.array(OpenerSchema),
  entries: EntriesSchema,
})

/** One opener as served to the Client: config fields plus launch availability (R01.11). */
export const OpenerViewSchema = OpenerSchema.extend({
  available: z.boolean(),
})

/** The wire view served by `GET /dsh-openers/config`. */
export const ConfigViewSchema = z.object({
  revision: z.number().int().nonnegative(),
  configPath: z.string().min(1),
  platform: z.enum(PLATFORM_KINDS),
  entries: EntriesSchema,
  openers: z.array(OpenerViewSchema),
})
