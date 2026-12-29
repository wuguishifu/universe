// Run with `nx test memories-client` (Node's built-in test runner, with SWC).
import { QueryClient } from '@tanstack/react-query';

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { dropAlbumItems } from '@libs/photos-library-client';
import type { AlbumEntriesPage } from '@projects/memories-contracts';

import {
  type AlbumEntriesData,
  collectionKeys,
  entriesOf,
  toEntriesData,
} from './collections';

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

describe('album entries', () => {
  it('keeps items and collections in order', () => {
    assert.deepEqual(entriesOf(toEntriesData(page)), page.entries);
  });

  it('loses items that leave the album, and keeps its collections', () => {
    const client = new QueryClient();
    const key = [...collectionKeys.entries('album'), 1, 0];
    client.setQueryData(key, toEntriesData(page));
    dropAlbumItems(client, 'album', ['a', 'c']);
    const data = client.getQueryData<AlbumEntriesData>(key);
    assert.ok(data);
    assert.deepEqual(entriesOf(data), [collection('bowling'), item('b')]);
  });
});
