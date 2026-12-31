import { albumHref, itemHref } from '@libs/photos-library-web';

import { type SearchParams, withQuery } from '../paths';

export const ALBUMS_PATH = '/albums';

/** How an album's shown: with each collection as one thing in it, or with `all`, every item. */
export type AlbumView = { all: boolean };

export function albumViewHref(slug: string, { all }: AlbumView): string {
  return withQuery(albumHref(ALBUMS_PATH, slug), 1, { all });
}

export function albumItemHref(
  slug: string,
  itemId: string,
  { all }: AlbumView,
): string {
  return withQuery(itemHref(ALBUMS_PATH, slug, itemId), 1, { all });
}

/** What `albumViewHref` and `albumItemHref` put in the URL. */
export function parseAlbumQuery(query: SearchParams): AlbumView {
  return { all: query.all === '1' };
}
