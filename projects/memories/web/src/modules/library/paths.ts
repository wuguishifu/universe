import type { LibraryFilter } from '@projects/memories-client';

import { type SearchParams, withQuery } from '../paths';

export const LIBRARY_PATH = '/library';
export const FAVORITES_PATH = '/favorites';

/** What the library shows: everything, the user's favorites, or what's in no album. */
export type LibraryView = 'all' | 'favorites' | 'unfiled';

export function filterOf(view: LibraryView): Required<LibraryFilter> {
  return { unfiled: view === 'unfiled', favorites: view === 'favorites' };
}

export function libraryHref(view: LibraryView): string {
  return withQuery(pathOf(view), 1, { unfiled: view === 'unfiled' });
}

export function libraryItemHref(itemId: string, view: LibraryView): string {
  return withQuery(`${pathOf(view)}/${itemId}`, 1, {
    unfiled: view === 'unfiled',
  });
}

/** Favorites are a section of their own. */
function pathOf(view: LibraryView): string {
  return view === 'favorites' ? FAVORITES_PATH : LIBRARY_PATH;
}

/** What `libraryHref` and `libraryItemHref` put in the library's URLs. */
export function parseLibraryView(
  query: SearchParams,
): Exclude<LibraryView, 'favorites'> {
  return query.unfiled === '1' ? 'unfiled' : 'all';
}
