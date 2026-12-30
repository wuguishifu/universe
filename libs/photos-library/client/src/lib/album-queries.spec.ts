// Run with `nx test photos-library-client` (Node's built-in test runner, with SWC).
import { QueryClient } from '@tanstack/react-query';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { albumKeys, dropAlbumItems, loadedItems } from './album-queries';

const page = (...ids: string[]) => ({
  items: ids.map((id) => ({ id })),
  page: 1,
  pageSize: 2,
  pageCount: 2,
  total: 3,
});

describe('dropAlbumItems', () => {
  it("takes them out of the album's pages, paged or infinite, and no other album's", () => {
    const client = new QueryClient();
    const paged = [...albumKeys.items('album'), { page: 1 }, 'window'];
    const infinite = [...albumKeys.items('album'), 'infinite', 'window'];
    const other = [...albumKeys.items('other'), { page: 1 }, 'window'];
    client.setQueryData(paged, page('a', 'b'));
    client.setQueryData(infinite, {
      pages: [page('a', 'b'), page('c')],
      pageParams: [1, 2],
    });
    client.setQueryData(other, page('a'));

    dropAlbumItems(client, 'album', ['a', 'c']);

    assert.deepEqual(client.getQueryData(paged), page('b'));
    assert.deepEqual(client.getQueryData(infinite), {
      pages: [page('b'), page()],
      pageParams: [1, 2],
    });
    assert.deepEqual(client.getQueryData(other), page('a'));
    assert.equal(client.getQueryState(paged)?.isInvalidated, true);
    assert.equal(client.getQueryState(other)?.isInvalidated, false);
  });
});

describe('loadedItems', () => {
  it('has an item once when a new one pushed it onto the next page', () => {
    const pages = [page('d', 'c'), page('c', 'b'), page('a')];
    assert.deepEqual(
      loadedItems({ pages }).map((item) => item.id),
      ['d', 'c', 'b', 'a'],
    );
  });

  it('is empty until something has loaded', () => {
    assert.deepEqual(loadedItems(undefined), []);
  });
});
