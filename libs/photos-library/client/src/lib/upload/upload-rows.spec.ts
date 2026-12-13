// Run with `nx test photos-library-client` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { UploadEntry } from './upload-queue';
import {
  canCancel,
  canRetry,
  summarizeUploads,
  type UploadRow,
  type UploadRowStatus,
} from './upload-rows';

let keys = 0;

function row(
  status: UploadRowStatus,
  { size = 1000, loaded = 0, batch = 1, inAlbum = false } = {},
): UploadRow<null> {
  const entry: UploadEntry<null> = {
    key: String(++keys),
    batch,
    album: { id: 'album-1', title: 'Trip' },
    file: null,
    name: `IMG_${keys}.HEIC`,
    size,
    loaded,
    phase: 'uploading',
  };
  return { entry, status, inAlbum };
}

const KEEP_OPEN = { keepOpen: 'Keep the app open' };

describe('summarizeUploads', () => {
  it('counts what is left to send, in bytes, while files send', () => {
    const summary = summarizeUploads(
      [
        row('sending', { size: 4000, loaded: 1000 }),
        row('waiting', { size: 2000 }),
        row('processing', { size: 3000 }),
      ],
      KEEP_OPEN,
    );
    assert.equal(summary.title, 'Uploading 2 files');
    assert.equal(summary.detail, '5.0 KB left · Keep the app open');
    assert.equal(summary.busy, true);
    assert.equal(summary.progress, 4000 / 9000);
  });

  it('says files are processing once they are all sent', () => {
    const summary = summarizeUploads(
      [row('processing'), row('added')],
      KEEP_OPEN,
    );
    assert.equal(summary.title, 'Processing 1 file');
    assert.equal(summary.busy, true);
    assert.equal(summary.progress, 1);
  });

  it('sums up a finished batch, failures first', () => {
    const summary = summarizeUploads(
      [row('added'), row('added'), row('duplicate'), row('failed')],
      KEEP_OPEN,
    );
    assert.equal(summary.title, '2 items added');
    assert.equal(summary.detail, '1 failed · 1 file already in the album');
    assert.equal(summary.busy, false);
  });

  it('leaves canceled and failed files out of the progress', () => {
    const summary = summarizeUploads(
      [row('canceled', { size: 5000 }), row('sending', { loaded: 500 })],
      KEEP_OPEN,
    );
    assert.equal(summary.progress, 0.5);
  });
});

describe('canRetry and canCancel', () => {
  it("retries what didn't get in, but not a file already in the album", () => {
    assert.equal(canRetry(row('canceled')), true);
    assert.equal(canRetry(row('failed')), true);
    assert.equal(canRetry(row('failed', { inAlbum: true })), false);
    assert.equal(canRetry(row('added')), false);
  });

  it('cancels only what is still waiting or sending', () => {
    assert.equal(canCancel(row('waiting')), true);
    assert.equal(canCancel(row('sending')), true);
    assert.equal(canCancel(row('processing')), false);
  });
});
