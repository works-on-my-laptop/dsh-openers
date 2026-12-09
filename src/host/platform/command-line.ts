/**
 * Build the `lpCommandLine` for one Windows launch (R02.12).
 *
 * A command line never comes from the browser. The Host builds it from the
 * configured executable and the configured argument array, whose `{path}`
 * placeholders were already replaced with a validated workspace directory.
 * Getting the quoting wrong would turn one argument into several, so the rules
 * here follow the MSVCRT / `CommandLineToArgvW` conventions exactly:
 *
 * - an argument with a non-zero length and no space, tab, or double quote is
 *   emitted unchanged;
 * - every other argument is wrapped in double quotes, each embedded `"` is
 *   escaped as `\"`, and any run of backslashes immediately before a quote
 *   (including the closing quote) is doubled.
 */

/** Characters that force an argument to be quoted. */
const QUOTING_CHARACTERS = /[ \t"]/

/**
 * Quote one argument under the Windows command-line rules.
 * @param argument - one argument, with `{path}` already substituted.
 * @returns the argument as it must appear in `lpCommandLine`.
 */
function quoteArgument(argument: string): string {
  if (argument !== '' && !QUOTING_CHARACTERS.test(argument)) return argument

  let quoted = '"'
  let backslashes = 0
  for (const character of argument) {
    if (character === '\\') {
      backslashes += 1
      continue
    }
    if (character === '"') {
      quoted += `${'\\'.repeat(backslashes * 2 + 1)}"`
      backslashes = 0
      continue
    }
    quoted += '\\'.repeat(backslashes) + character
    backslashes = 0
  }
  return `${quoted}${'\\'.repeat(backslashes * 2)}"`
}

/**
 * Build the complete command line for one launch.
 * @param exe - configured executable path.
 * @param argv - configured argument array, with `{path}` already substituted.
 * @returns the command line Windows receives through `CreateProcess`.
 */
export function buildCommandLine(exe: string, argv: readonly string[]): string {
  return [exe, ...argv].map(quoteArgument).join(' ')
}
