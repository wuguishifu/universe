/** The library page a `?page=` value asks for: a whole number from 1, or 1 for anything else. */
export function parsePage(value: string | null): number {
  const page = Number(value);
  return Number.isSafeInteger(page) && page >= 1 ? page : 1;
}

/** The link to a library page: the first is the page's own path, with no `?page=`. */
export function pageHref(pathname: string, page: number): string {
  return page === 1 ? pathname : `${pathname}?page=${page}`;
}

/**
 * The page links to show for `current` of `count` pages: always the first and last, the current
 * one and its neighbours, and an ellipsis for each run of pages left out. A gap of a single page
 * shows that page instead, since an ellipsis would take as much room.
 */
export function pageLinks(
  current: number,
  count: number,
): (number | 'ellipsis')[] {
  const shown = new Set(
    [1, current - 1, current, current + 1, count].filter(
      (page) => page >= 1 && page <= count,
    ),
  );
  const pages = [...shown].sort((a, b) => a - b);
  const links: (number | 'ellipsis')[] = [];
  for (const [i, page] of pages.entries()) {
    const previous = pages[i - 1];
    if (previous !== undefined && page - previous === 2) links.push(page - 1);
    else if (previous !== undefined && page - previous > 2) {
      links.push('ellipsis');
    }
    links.push(page);
  }
  return links;
}
