// Pure, with no imports, so `node --test` can load it on Node's type stripping.

/**
 * An `ILIKE` pattern that finds `text` anywhere, even inside a word, as find-in-page does. `%`,
 * `_` and `\` in it are matched as themselves.
 */
export function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (char) => `\\${char}`)}%`;
}
