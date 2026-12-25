/** The longest display name someone can choose. */
export const MAX_DISPLAY_NAME_LENGTH = 40;

/**
 * A display name as it's saved: trimmed, with any run of whitespace (line breaks included) as one
 * space. Blank is null, which is no display name; undefined is one that's too long.
 */
export function normalizeDisplayName(value: string): string | null | undefined {
  const name = value.replace(/\s+/g, ' ').trim();
  if (name.length > MAX_DISPLAY_NAME_LENGTH) return undefined;
  return name || null;
}
