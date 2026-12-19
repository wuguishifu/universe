// Run with `nx test memories-client` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { UploadEntry } from '@libs/photos-library-client';

import {
  followEntries,
  followStatuses,
  nextToAdd,
  setUploadState,
  type ThreadUpload,
  threadUploadPurpose,
} from './thread-uploads';

const entry = (
  key: string,
  more: Partial<UploadEntry<null>> = {},
): UploadEntry<null> => ({
  key,
  batch: 1,
  album: null,
  purpose: threadUploadPurpose('t1', 'screenshot', 'Towel'),
  file: null,
  name: `${key}.png`,
  size: 1,
  loaded: 0,
  phase: 'uploading',
  ...more,
});
const sent = (key: string, more: Partial<UploadEntry<null>> = {}) =>
  entry(key, { phase: 'uploaded', uploadId: `up-${key}`, ...more });
const item = (key: string) => ({
  uploadId: `up-${key}`,
  state: 'processing' as const,
  itemId: `item-${key}`,
});
const ids = (uploads: readonly ThreadUpload[]) => uploads.map((u) => u.itemId);

describe('uploads into a thread', () => {
  it('only follows files for a thread', () => {
    const uploads = followEntries(
      [],
      [
        entry('a'),
        entry('b', { purpose: undefined }),
        entry('c', { purpose: { id: 'other', title: 'Other' } }),
        entry('d', { purpose: threadUploadPurpose('t2', 'context', 'Beach') }),
      ],
    );
    assert.deepEqual(
      uploads.map((u) => [u.key, u.threadId, u.role, u.threadTitle]),
      [
        ['a', 't1', 'screenshot', 'Towel'],
        ['d', 't2', 'context', 'Beach'],
      ],
    );
  });

  it('adds them in the order they were picked, whichever is up first', () => {
    let uploads = followEntries([], [entry('a'), sent('b'), sent('c')]);
    uploads = followStatuses(uploads, [item('b'), item('c')]);
    assert.deepEqual(nextToAdd(uploads), []);

    uploads = followEntries(uploads, [sent('a'), sent('b'), sent('c')]);
    uploads = followStatuses(uploads, [item('a')]);
    assert.deepEqual(ids(nextToAdd(uploads)), ['item-a', 'item-b', 'item-c']);
  });

  it("doesn't wait for one that failed or was canceled", () => {
    let uploads = followEntries(
      [],
      [entry('a', { phase: 'failed' }), sent('b'), sent('c')],
    );
    uploads = followStatuses(uploads, [
      { uploadId: 'up-b', state: 'failed', stage: 'upload', error: 'No' },
      item('c'),
    ]);
    assert.deepEqual(ids(nextToAdd(uploads)), ['item-c']);
  });

  it('adds the item the library has for a file sent before', () => {
    const uploads = followStatuses(followEntries([], [sent('a')]), [
      { uploadId: 'up-a', state: 'duplicate', duplicateOf: 'item-old' },
    ]);
    assert.deepEqual(ids(nextToAdd(uploads)), ['item-old']);
  });

  it("doesn't wait for a file sent before whose item was deleted", () => {
    const uploads = followStatuses(followEntries([], [sent('a'), sent('b')]), [
      { uploadId: 'up-a', state: 'duplicate', duplicateOf: null },
      item('b'),
    ]);
    assert.deepEqual(ids(nextToAdd(uploads)), ['item-b']);
  });

  it('adds each once, and the next only after', () => {
    const entries = [sent('a'), sent('b')];
    let uploads = followStatuses(followEntries([], entries), [item('a')]);
    uploads = setUploadState(uploads, new Set(['a']), 'adding');
    uploads = followStatuses(uploads, [item('a'), item('b')]);
    assert.deepEqual(nextToAdd(uploads), []);
    uploads = setUploadState(uploads, new Set(['a']), 'over');
    uploads = followStatuses(followEntries(uploads, entries), [item('a')]);
    assert.deepEqual(ids(nextToAdd(uploads)), ['item-b']);
  });

  it('holds the rest back behind ones that failed to be added', () => {
    let uploads = followStatuses(followEntries([], [sent('a'), sent('b')]), [
      item('a'),
      item('b'),
    ]);
    uploads = setUploadState(uploads, new Set(['a']), 'failed');
    assert.deepEqual(nextToAdd(uploads), []);
    assert.deepEqual(
      ids(nextToAdd(setUploadState(uploads, new Set(['a']), 'item'))),
      ['item-a', 'item-b'],
    );
    assert.deepEqual(
      ids(nextToAdd(setUploadState(uploads, new Set(['a']), 'over'))),
      ['item-b'],
    );
  });

  it('keeps following one sent after the tray forgets it', () => {
    let uploads = followEntries([], [sent('a'), entry('b')]);
    uploads = followEntries(uploads, []);
    assert.deepEqual(
      uploads.map((u) => u.key),
      ['a'],
    );
    uploads = followStatuses(uploads, [item('a')]);
    assert.deepEqual(ids(nextToAdd(uploads)), ['item-a']);
  });

  it('keeps the order when a newer batch clears finished ones', () => {
    const keys = (uploads: readonly ThreadUpload[]) =>
      uploads.map((u) => u.key);
    let uploads = followEntries([], [entry('a'), sent('b'), entry('c')]);
    uploads = followStatuses(uploads, [item('b')]);
    uploads = followEntries(uploads, [entry('a'), entry('c'), entry('d')]);
    assert.deepEqual(keys(uploads), ['a', 'b', 'c', 'd']);
    assert.deepEqual(nextToAdd(uploads), []);

    // The last of the batch before can be gone too, or all of it.
    uploads = followStatuses(followEntries([], [entry('a'), sent('b')]), [
      item('b'),
    ]);
    assert.deepEqual(
      keys(followEntries(uploads, [entry('a'), entry('c'), entry('d')])),
      ['a', 'b', 'c', 'd'],
    );
    uploads = followEntries([], [sent('a'), sent('b')]);
    assert.deepEqual(keys(followEntries(uploads, [entry('c')])), [
      'a',
      'b',
      'c',
    ]);
  });

  it("puts a Live Photo's video sent on its own after its still", () => {
    const uploads = followEntries([], [entry('a'), entry('b')]);
    assert.deepEqual(
      followEntries(uploads, [entry('a'), entry('a-video'), entry('b')]).map(
        (u) => u.key,
      ),
      ['a', 'a-video', 'b'],
    );
  });

  it('follows a retry as a new upload', () => {
    let uploads = followEntries([], [entry('a', { phase: 'failed' })]);
    uploads = followEntries(uploads, [entry('a')]);
    uploads = followEntries(uploads, [sent('a', { uploadId: 'up-2' })]);
    assert.deepEqual(
      uploads.map((u) => [u.state, u.uploadId]),
      [['sent', 'up-2']],
    );
  });

  it('is the same array when nothing changed', () => {
    const uploads = followEntries([], [entry('a'), sent('b')]);
    assert.equal(
      followEntries(uploads, [entry('a', { loaded: 1 }), sent('b')]),
      uploads,
    );
    assert.equal(followStatuses(uploads, []), uploads);
  });
});
