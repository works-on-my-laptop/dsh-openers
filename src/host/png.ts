/**
 * PNG recognition for the exe icon chain. The extractor saves PNG and the cache
 * stores exactly what the extractor produced, so a byte sequence that does not
 * start with the PNG signature is corrupt rather than a usable icon (R01.12).
 */

/** The eight-byte PNG file signature. */
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const

/**
 * Whether bytes start with the PNG signature.
 * @param bytes - candidate image bytes.
 * @returns true for a plausible PNG, false for an empty or foreign byte sequence.
 */
export function isPngBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < PNG_SIGNATURE.length) return false
  return PNG_SIGNATURE.every((byte, index) => bytes[index] === byte)
}
