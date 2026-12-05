/**
 * Build the argument vector of one launch (R01.13). Pure: no clock, no
 * filesystem, no platform. `{path}` is replaced everywhere it appears; when no
 * argument carries the token the directory is appended once, which keeps the
 * VS Code/Fork style command working unchanged.
 */

/** The token replaced with the workspace directory in an opener's args. */
export const PATH_TOKEN = '{path}'

/**
 * Substitute the workspace directory into an opener's configured arguments.
 * @param args - configured argument templates, in order.
 * @param directory - absolute workspace directory.
 * @returns the argument vector handed to the platform launcher.
 */
export function buildArgv(args: readonly string[], directory: string): string[] {
  const argv: string[] = []
  let substituted = false
  for (const arg of args) {
    if (arg.includes(PATH_TOKEN)) {
      argv.push(arg.split(PATH_TOKEN).join(directory))
      substituted = true
    } else {
      argv.push(arg)
    }
  }
  return substituted ? argv : [...argv, directory]
}
