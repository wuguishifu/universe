import { albumHref, itemHref } from '@libs/photos-library-web';

import { parsePage, type SearchParams, withQuery } from '../paths';

export const ALBUMS_PATH = '/albums';

/** How an album's shown: with each collection as one thing in it, or with `all`, every item. */
export type AlbumView = { all: boolean };

export function albumViewHref(
  slug: string,
  { all, page }: AlbumView & { page?: number },
): string {
  return withQuery(albumHref(ALBUMS_PATH, slug), page, { all });
}

export function albumItemHref(
  slug: string,
  itemId: string,
  { all }: AlbumView,
): string {
  return withQuery(itemHref(ALBUMS_PATH, slug, itemId), 1, { all });
}

/** What `albumViewHref` and `albumItemHref` put in the URL. */
export function parseAlbumQuery(
  query: SearchParams,
): AlbumView & { page: number } {
  return { all: query.all === '1', page: parsePage(query) };
}
