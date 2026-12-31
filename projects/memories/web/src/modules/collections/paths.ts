import { withQuery } from '../paths';

export const COLLECTIONS_PATH = '/collections';

export function collectionsHref(page?: number): string {
  return withQuery(COLLECTIONS_PATH, page);
}

export function collectionHref(collectionId: string): string {
  return `${COLLECTIONS_PATH}/${collectionId}`;
}

export function collectionItemHref(
  collectionId: string,
  itemId: string,
): string {
  return `${collectionHref(collectionId)}/${itemId}`;
}
