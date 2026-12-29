import { withQuery } from '../paths';

export const COLLECTIONS_PATH = '/collections';

export function collectionsHref(page?: number): string {
  return withQuery(COLLECTIONS_PATH, page);
}

export function collectionHref(collectionId: string, page?: number): string {
  return withQuery(`${COLLECTIONS_PATH}/${collectionId}`, page);
}

export function collectionItemHref(
  collectionId: string,
  itemId: string,
): string {
  return `${collectionHref(collectionId)}/${itemId}`;
}
