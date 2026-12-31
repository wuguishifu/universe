import type { LibraryFilter } from '@projects/memories-client';

import { type SearchParams, withQuery } from '../paths';

export const LIBRARY_PATH = '/library';

/** What the library shows: everything, the user's favorites, or what's in no album. */
export const LIBRARY_VIEWS = ['all', 'favorites', 'unfiled'] as const;
export type LibraryView = (typeof LIBRARY_VIEWS)[number];

export function filterOf(view: LibraryView): Required<LibraryFilter> {
  return { unfiled: view === 'unfiled', favorites: view === 'favorites' };
}

export function libraryHref(view: LibraryView): string {
  return withQuery(LIBRARY_PATH, 1, filterOf(view));
}

export function libraryItemHref(itemId: string, view: LibraryView): string {
  return withQuery(`${LIBRARY_PATH}/${itemId}`, 1, filterOf(view));
}

/** What `libraryHref` and `libraryItemHref` put in the URL. */
export function parseLibraryView(query: SearchParams): LibraryView {
  return LIBRARY_VIEWS.find((view) => query[view] === '1') ?? 'all';
}
