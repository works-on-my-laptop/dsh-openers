/**
 * The shared "open with" glyph (R02.9, R02.10): a box with an arrow leaving it,
 * authored on a 16×16 grid. The inline client glyph and the packaged
 * `icon.svg` both draw these exact paths, and a test pins the two together so
 * the plugin icon cannot drift from the button.
 */
export const OPEN_WITH_GLYPH_PATHS = [
  'M6.5 3.5h-3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1v-3',
  'M9.5 2.5h4v4',
  'm13.5 2.5-6 6',
] as const
