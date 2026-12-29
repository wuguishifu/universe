import { parsePage, type SearchParams, withQuery } from '../paths';

export const LIBRARY_PATH = '/library';

/** What the library shows: everything, or only what's in no album. */
export type LibraryFilter = { unfiled: boolean };

export function libraryHref({
  unfiled,
  page,
}: LibraryFilter & { page?: number }): string {
  return withQuery(LIBRARY_PATH, page, { unfiled });
}

export function libraryItemHref(
  itemId: string,
  { unfiled }: LibraryFilter,
): string {
  return withQuery(`${LIBRARY_PATH}/${itemId}`, 1, { unfiled });
}

/** What `libraryHref` and `libraryItemHref` put in the URL. */
export function parseLibraryQuery(
  query: SearchParams,
): LibraryFilter & { page: number } {
  return { unfiled: query.unfiled === '1', page: parsePage(query) };
}
