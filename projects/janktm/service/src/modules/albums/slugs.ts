// No imports, so its spec can run this file on Node's type stripping.

/** "2022-06-12 GRADUATION!" → "2022-06-12-graduation". Never empty. */
export function slugify(name: string): string {
  const slug = name
    .normalize('NFKD')
    // Combining marks, so "café" becomes "cafe" rather than "caf".
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
  return slug || 'album';
}
