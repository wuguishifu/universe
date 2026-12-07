/** By recording time: `desc` is newest first, the default. */
export type LibraryOrder = 'asc' | 'desc';

/** What the library shows: a page (from 1) of the cuts of one game and/or category, in an order. */
export type LibraryView = {
  page: number;
  game?: string;
  category?: string;
  order: LibraryOrder;
};

/** Reads a view from the library's query string: `?page=`, `?game=`, `?category=`, `?sort=`. */
export function parseLibraryView(params: {
  get(name: string): string | null;
}): LibraryView {
  return {
    page: parsePage(params.get('page')),
    game: params.get('game') || undefined,
    category: params.get('category') || undefined,
    order: params.get('sort') === 'oldest' ? 'asc' : 'desc',
  };
}

/** The library page a `?page=` value asks for: a whole number from 1, or 1 for anything else. */
export function parsePage(value: string | null): number {
  const page = Number(value);
  return Number.isSafeInteger(page) && page >= 1 ? page : 1;
}

/** The link to a view of the library. What it leaves out (page 1, newest first, all) is the default. */
export function libraryHref(pathname: string, view: LibraryView): string {
  const params = new URLSearchParams();
  if (view.game !== undefined) params.set('game', view.game);
  if (view.category !== undefined) params.set('category', view.category);
  if (view.order === 'asc') params.set('sort', 'oldest');
  if (view.page !== 1) params.set('page', String(view.page));
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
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
