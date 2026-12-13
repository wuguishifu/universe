/** `<basePath>/<slug>`, or a page of it (from 1). */
export function albumHref(basePath: string, slug: string, page = 1): string {
  return page > 1 ? `${basePath}/${slug}?page=${page}` : `${basePath}/${slug}`;
}

/** An item in its album: `<basePath>/<slug>/<itemId>`. */
export function itemHref(
  basePath: string,
  slug: string,
  itemId: string,
): string {
  return `${albumHref(basePath, slug)}/${itemId}`;
}
