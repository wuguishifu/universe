import {
  CLIP_CATEGORIES,
  type ClipCategory,
  type LibraryCut,
  type LibraryPage,
  MAX_LIBRARY_SEARCH_LENGTH,
} from '@projects/clipper-contracts';

/** By recording time: `desc` is newest first, the default. */
export type LibraryOrder = 'asc' | 'desc';

/**
 * What the library shows: a page (from 1) of the cuts of one game and/or category, in an order; or
 * with `q`, the ones that best match a search, best first, on one page.
 */
export type LibraryView = {
  page: number;
  game?: string;
  category?: string;
  order: LibraryOrder;
  q?: string;
  /**
   * Only the cuts with the search's text in their title or transcript, even inside a word, not
   * ones that match by meaning. Needs `q`.
   */
  exact?: boolean;
};

/** A view whose category is one clipper-service knows, so it can be asked for. */
export type ValidLibraryView = Omit<LibraryView, 'category'> & {
  category?: ClipCategory;
};

/** What a list that loads more as it scrolls shows: a view without a page. */
export type LibraryListView = Omit<ValidLibraryView, 'page'>;

/**
 * The cuts of a list's pages, in order. Pages are counted from the start of the library, so a cut
 * made between loading two of them moves the last one of the first onto the second: it's listed
 * once. A cut deleted between them moves the first one of the second onto the first, so that one
 * is missing until the pages load again. `useDeleteCut` loads them again itself, which leaves only
 * cuts deleted somewhere else.
 */
export function cutsOfPages(pages: readonly LibraryPage[]): LibraryCut[] {
  const cuts = new Map<string, LibraryCut>();
  for (const page of pages) {
    for (const cut of page.cuts) {
      if (!cuts.has(cut.cutId)) cuts.set(cut.cutId, cut);
    }
  }
  return [...cuts.values()];
}

/** Whether `?category=` names a category; the service refuses any other. */
export function isCategory(value: string): value is ClipCategory {
  return CLIP_CATEGORIES.some((category) => category === value);
}

/**
 * The view to show for `view`. A category that isn't one (an edited link) is dropped, starting
 * from the first page, rather than matching nothing; a page past the end (cuts were replaced, or
 * an old link) is the last one, once `pageCount` is known. Where it differs from `view`, the
 * library goes there instead.
 */
export function normalizeView(
  view: LibraryView,
  pageCount?: number,
): ValidLibraryView {
  const { category, ...rest } = view;
  if (category !== undefined && !isCategory(category)) {
    return { ...rest, page: 1 };
  }
  // A search has one page.
  if (view.q !== undefined) return { ...rest, category, page: 1 };
  const page =
    pageCount !== undefined && pageCount > 0
      ? Math.min(view.page, pageCount)
      : view.page;
  return { ...rest, category, page };
}

/**
 * Reads a view from the library's query string: `?q=`, `?exact=1`, `?page=`, `?game=`,
 * `?category=`, `?sort=`.
 */
export function parseLibraryView(params: {
  get(name: string): string | null;
}): LibraryView {
  return {
    page: parsePage(params.get('page')),
    game: params.get('game') || undefined,
    category: params.get('category') || undefined,
    order: params.get('sort') === 'oldest' ? 'asc' : 'desc',
    q: parseSearch(params.get('q')),
    exact: params.get('exact') === '1' || undefined,
  };
}

/**
 * A search as the library asks for it: trimmed, and cut to the longest the service takes. Blank
 * is no search.
 */
export function parseSearch(
  value: string | null | undefined,
): string | undefined {
  const q = value?.trim().slice(0, MAX_LIBRARY_SEARCH_LENGTH).trim();
  return q || undefined;
}

/** The library page a `?page=` value asks for: a whole number from 1, or 1 for anything else. */
export function parsePage(value: string | null): number {
  const page = Number(value);
  return Number.isSafeInteger(page) && page >= 1 ? page : 1;
}

/**
 * The link to a view of the library. What it leaves out (no search, page 1, newest first, all) is
 * the default.
 */
export function libraryHref(pathname: string, view: LibraryView): string {
  const params = new URLSearchParams();
  if (view.q !== undefined) params.set('q', view.q);
  // Only a search can be exact; without one it's left out, so it doesn't linger in links.
  if (view.q !== undefined && view.exact) params.set('exact', '1');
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
