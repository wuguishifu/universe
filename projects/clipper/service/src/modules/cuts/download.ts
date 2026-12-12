// Pure, with no imports, so `node --test` can load it on Node's type stripping.

/**
 * Whether `viewerId` (null when signed out) can download a cut: its owner always, and anyone else
 * once it's public. The same people who can see its share page, so a private cut is a 404 to
 * everyone else here too.
 */
export function canDownloadCut(
  cut: { visibility: string; ownerId: string },
  viewerId: string | null,
): boolean {
  return cut.visibility === 'public' || cut.ownerId === viewerId;
}

/**
 * What a downloaded cut is saved as: its title, e.g. "Clutch ace.mp4", without characters file
 * systems refuse.
 */
export function cutFilename(title: string): string {
  const safe = [...title]
    .map((char) => (char < ' ' || '\\/:*?"<>|'.includes(char) ? '_' : char))
    .join('')
    .trim();
  return `${safe || 'Clip'}.mp4`;
}
