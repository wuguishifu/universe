import { existsSync, readFileSync } from 'node:fs';

/** Where Discord serves an app's icon, at the size the game pickers show it (2x, for sharp edges). */
const iconUrl = (icon: string) =>
  `https://cdn.discordapp.com/app-icons/${icon}.png?size=32`;

/** `<application id>/<icon hash>`, as projects/clipper/games writes them. */
const ICON = /^\d{1,20}\/(a_)?[0-9a-f]{32}$/;

/**
 * Each game's icon URL by name, from the icons file built into the image (see
 * projects/clipper/games). Empty without the file, or with one that isn't an icons file, so the
 * pickers show placeholders rather than the service failing to start.
 */
export const loadGameIcons = (path: string): Map<string, string> => {
  const icons = new Map<string, string>();
  if (!existsSync(path)) return icons;
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
  const entries =
    typeof parsed === 'object' &&
    parsed !== null &&
    'icons' in parsed &&
    typeof parsed.icons === 'object' &&
    parsed.icons !== null
      ? Object.entries(parsed.icons)
      : [];
  for (const [name, icon] of entries) {
    if (typeof icon === 'string' && ICON.test(icon)) {
      icons.set(name, iconUrl(icon));
    }
  }
  return icons;
};

/** The icons of `names` that have one. */
export const lookUpGameIcons = (
  icons: ReadonlyMap<string, string>,
  names: readonly string[],
): Record<string, string> => {
  const found: Record<string, string> = Object.create(null);
  for (const name of names) {
    const url = icons.get(name);
    if (url !== undefined) found[name] = url;
  }
  return found;
};
