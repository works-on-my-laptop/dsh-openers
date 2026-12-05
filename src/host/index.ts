/**
 * Host half of dsh-openers. `apply` builds the real dependencies — the config
 * path and icon cache under `DSH_HOME`, and the platform adapter for the
 * running system — and hands them to `mount`, which owns the routes and is the
 * seam tests use with a fake platform and temporary directories.
 */
import { resolveConfigPath, resolveIconCacheDir } from './paths'
import { createPlatform } from './platform'
import { mount } from './routes'

/** Services the Host half needs before it can register its routes. */
export const inject = ['webServer', 'connection']

export {
  CONFIG_ROUTE,
  ENTRIES_ROUTE,
  ICON_PREVIEW_ROUTE,
  ICON_ROUTE,
  MAX_BODY_BYTES,
  type MountDeps,
  mount,
  OPEN_CONFIG_ROUTE,
  OPEN_ROUTE,
  OPENERS_ROUTE,
  ORDER_ROUTE,
} from './routes'

/**
 * Register the plugin's Host contributions.
 * @param ctx - Host plugin context supplied by DSH.
 */
export function apply(ctx: DshHost.Context): void {
  mount(ctx, {
    configPath: resolveConfigPath(),
    platform: createPlatform(),
    iconCacheDirectory: resolveIconCacheDir(),
  })
}
