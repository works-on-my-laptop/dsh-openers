/**
 * Rendered opener icons (R01.12). The generic placeholder is inline SVG so it
 * follows `currentColor` in both themes; an opener's icon is the Host image
 * URL, which resolves the fixed custom → exe → none chain, and any load error
 * falls back to that same placeholder. A 404 or an unreadable file therefore
 * never leaves a broken image in a button or a menu row.
 */
import { type ReactNode, useState } from 'react'
import type { OpenerIconSource } from './openers'

/** The icon size used by entry buttons and context-menu rows. */
const DEFAULT_ICON_SIZE = 14

/**
 * The inline generic opener glyph.
 * @param props.size - rendered square size in pixels.
 * @returns the SVG placeholder.
 */
export function GenericOpenerGlyph({ size = DEFAULT_ICON_SIZE }: { readonly size?: number }): ReactNode {
  return (
    <svg
      className="dsh-openers-glyph"
      viewBox="0 0 16 16"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <path d="M6.5 3.5h-3a1 1 0 0 0-1 1v7a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1v-3" />
      <path d="M9.5 2.5h4v4" />
      <path d="m13.5 2.5-6 6" />
    </svg>
  )
}

/**
 * Render one opener's icon source, falling back to the glyph after a load error.
 * @param props.source - generic glyph or the Host image URL.
 * @param props.size - rendered square size in pixels.
 * @returns the image, or the inline glyph.
 */
export function OpenerIcon({
  source,
  size = DEFAULT_ICON_SIZE,
}: {
  readonly source: OpenerIconSource
  readonly size?: number
}): ReactNode {
  const [failedUrl, setFailedUrl] = useState<string>()
  if (source.kind === 'generic' || source.url === failedUrl) return <GenericOpenerGlyph size={size} />
  return (
    <img
      className="dsh-openers-glyph-image"
      src={source.url}
      width={size}
      height={size}
      alt=""
      draggable={false}
      onError={() => setFailedUrl(source.url)}
    />
  )
}

/**
 * The keyed `contextMenu.icon` cell every opener row dispatches.
 * @param props.icon - the captured icon metadata, including an optional image URL.
 * @returns the source image or the generic glyph.
 */
export function ContextMenuOpenerIcon({ icon }: DshClient.ContextMenuIconProps): ReactNode {
  if (icon.src === undefined) return <GenericOpenerGlyph />
  return <OpenerIcon source={{ kind: 'image', url: icon.src }} />
}
