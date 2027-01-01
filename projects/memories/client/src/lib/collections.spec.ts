// Run with `nx test memories-client` (Node's built-in test runner, with SWC).
import { QueryClient } from '@tanstack/react-query';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { dropAlbumItems, type TimelinePage } from '@libs/photos-library-client';
import type {
  AlbumEntriesPage,
  Collection,
} from '@projects/memories-contracts';

import { collectionKeys, joinPages, toTimelinePage } from './collections';

const item = (id: string): AlbumEntriesPage['entries'][number] => ({
  type: 'item',
  item: {
    id,
    albumId: 'album',
    name: `${id}.jpg`,
    kind: 'photo',
    isLivePhoto: false,
    takenAt: 0,
    width: null,
    height: null,
    durationMs: null,
    thumb: null,
    hover: null,
    canDelete: true,
  },
});
const collection = (id: string): AlbumEntriesPage['entries'][number] => ({
  type: 'collection',
  collection: {
    id,
    title: id,
    album: { id: 'album', slug: 'album', title: 'Album' },
    itemCount: 2,
    startAt: 0,
    endAt: 0,
    createdAt: 0,
    covers: [],
  },
});
const page: AlbumEntriesPage = {
  entries: [item('a'), collection('bowling'), item('b'), item('c')],
  page: 1,
  pageSize: 60,
  pageCount: 1,
  total: 4,
};

describe('toTimelinePage', () => {
  it('has the items, and where everything goes', () => {
    const { items, order } = toTimelinePage(page);
    assert.deepEqual(
      items.map(({ id }) => id),
      ['a', 'b', 'c'],
    );
    assert.deepEqual(
      order?.map((entry) =>
        entry.type === 'item' ? entry.itemId : entry.other.id,
      ),
      ['a', 'bowling', 'b', 'c'],
    );
  });

  it('loses items that leave the album', () => {
    const client = new QueryClient();
    const key = [...collectionKeys.entries('album'), 'items', 1];
    const monthsKey = [...collectionKeys.entries('album'), 'months'];
    const months = { months: [{ month: '2025-12', count: 4 }] };
    client.setQueryData(key, toTimelinePage(page));
    client.setQueryData(monthsKey, months);
    dropAlbumItems(client, 'album', ['a', 'c']);
    const left = client.getQueryData<TimelinePage<Collection>>(key);
    assert.deepEqual(
      left?.items.map(({ id }) => id),
      ['b'],
    );
    assert.equal(client.getQueryData(monthsKey), months);
  });
});

describe("the collections' pages as one list", () => {
  const pageOf = (page: number, ids: string[]) => ({
    collections: ids.map((id) => {
      const entry = collection(id);
      assert(entry.type === 'collection');
      return entry.collection;
    }),
    page,
    pageSize: 2,
    pageCount: 2,
    total: 3,
  });

  it('has one that moved to the next page only once', () => {
    const { total, collections } = joinPages({
      pages: [pageOf(1, ['a', 'b']), pageOf(2, ['b', 'c'])],
    });
    assert.equal(total, 3);
    assert.deepEqual(
      collections.map(({ id }) => id),
      ['a', 'b', 'c'],
    );
  });
});
