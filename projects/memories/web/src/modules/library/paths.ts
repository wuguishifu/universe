import { type SearchParams, withQuery } from '../paths';

export const LIBRARY_PATH = '/library';

/** What the library shows: everything, or only what's in no album. */
export type LibraryFilter = { unfiled: boolean };

export function libraryHref({ unfiled }: LibraryFilter): string {
  return withQuery(LIBRARY_PATH, 1, { unfiled });
}

export function libraryItemHref(
  itemId: string,
  { unfiled }: LibraryFilter,
): string {
  return withQuery(`${LIBRARY_PATH}/${itemId}`, 1, { unfiled });
}

/** What `libraryHref` and `libraryItemHref` put in the URL. */
export function parseLibraryQuery(query: SearchParams): LibraryFilter {
  return { unfiled: query.unfiled === '1' };
}
