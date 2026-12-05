/**
 * Where the Host reads the opener config and writes its caches (R01.1, R01.12).
 * `$DSH_HOME` when it is set and non-blank, otherwise `~/.dsh`.
 */
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Resolve the DSH home directory.
 * @param env - environment to read `DSH_HOME` from.
 * @param homeDir - user home directory used when `DSH_HOME` is absent.
 * @returns the absolute DSH home path.
 */
export function resolveDshHome(env: NodeJS.ProcessEnv = process.env, homeDir: string = homedir()): string {
  const configuredHome = env.DSH_HOME?.trim()
  return configuredHome === undefined || configuredHome === '' ? join(homeDir, '.dsh') : configuredHome
}

/**
 * Resolve the absolute config path.
 * @param env - environment to read `DSH_HOME` from.
 * @param homeDir - user home directory used when `DSH_HOME` is absent.
 * @returns the absolute path of `settings.json`.
 */
export function resolveConfigPath(env: NodeJS.ProcessEnv = process.env, homeDir: string = homedir()): string {
  return join(resolveDshHome(env, homeDir), 'plugins', 'dsh-openers', 'settings.json')
}

/**
 * Resolve the cache directory for extracted exe icons (ADR-0005).
 * @param env - environment to read `DSH_HOME` from.
 * @param homeDir - user home directory used when `DSH_HOME` is absent.
 * @returns the absolute path of `cache/dsh-openers/icons`.
 */
export function resolveIconCacheDir(env: NodeJS.ProcessEnv = process.env, homeDir: string = homedir()): string {
  return join(resolveDshHome(env, homeDir), 'cache', 'dsh-openers', 'icons')
}
