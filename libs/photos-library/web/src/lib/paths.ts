/** `<basePath>/<slug>`. */
export function albumHref(basePath: string, slug: string): string {
  return `${basePath}/${slug}`;
}

/** An item in its album: `<basePath>/<slug>/<itemId>`. */
export function itemHref(
  basePath: string,
  slug: string,
  itemId: string,
): string {
  return `${albumHref(basePath, slug)}/${itemId}`;
}
