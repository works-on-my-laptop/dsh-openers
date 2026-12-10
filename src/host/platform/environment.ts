/**
 * The child environment every launch starts with (R01.13). Credential-bearing
 * variables are dropped so a configured application never inherits the Host's
 * API keys, while variables an application legitimately needs are kept.
 */

/**
 * Environment variables whose values are credentials, not launch context.
 * Matched at the end of the name; `SSH_AUTH_SOCK` is the one auth-shaped
 * variable a launched application may legitimately need, so it is kept.
 */
export const CREDENTIAL_ENV =
  /(?:API_?KEY|ACCESS_KEY|ACCESS_TOKEN|AUTH_TOKEN|SECRET|TOKEN|PASSWORD|CREDENTIALS?|PRIVATE_KEY|CONNECTION_STRING|DATABASE_URL)$/iu

/** The variable kept even though its name ends in `SOCK`-adjacent auth shape. */
export const KEPT_AUTH_ENV = 'SSH_AUTH_SOCK'

/**
 * Copy an environment without credential-bearing variables (R01.13).
 * @param env - source environment, usually `process.env`.
 * @returns a new environment safe to hand to a launched application.
 */
export function launchEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([key]) => key === KEPT_AUTH_ENV || !CREDENTIAL_ENV.test(key)))
}
