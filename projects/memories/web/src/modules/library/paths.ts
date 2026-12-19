export const LIBRARY_PATH = '/library';

/** What the library shows: everything, or only what's in no album or thread. */
export type LibraryFilter = { unfiled: boolean };

type SearchParams = Record<string, string | string[] | undefined>;

export function libraryHref({
  unfiled,
  page = 1,
}: LibraryFilter & { page?: number }): string {
  return withQuery(LIBRARY_PATH, { unfiled, page });
}

export function libraryItemHref(
  itemId: string,
  { unfiled }: LibraryFilter,
): string {
  return withQuery(`${LIBRARY_PATH}/${itemId}`, { unfiled, page: 1 });
}

/** What `libraryHref` and `libraryItemHref` put in the URL. */
export function parseLibraryQuery({
  unfiled,
  page,
}: SearchParams): LibraryFilter & { page: number } {
  const number = Number(typeof page === 'string' ? page : 1);
  return {
    unfiled: unfiled === '1',
    page: Number.isSafeInteger(number) && number >= 1 ? number : 1,
  };
}

function withQuery(
  path: string,
  { unfiled, page }: { unfiled: boolean; page: number },
): string {
  const query = new URLSearchParams();
  if (unfiled) query.set('unfiled', '1');
  if (page > 1) query.set('page', String(page));
  return query.size > 0 ? `${path}?${query}` : path;
}
