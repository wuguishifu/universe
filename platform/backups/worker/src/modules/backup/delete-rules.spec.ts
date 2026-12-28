// Run with `nx test backups-worker` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  confirmDeleted,
  deleteRefusal,
  NotDeletedError,
} from './delete-rules.ts';

const COPY = { bucket: 'app-backups', key: 'cuts/a.mp4' };

describe('deleteRefusal', () => {
  it('only allows the listed buckets', () => {
    const allowed = new Set(['app-backups']);
    assert.equal(deleteRefusal('app-backups', allowed), null);
    assert.match(
      deleteRefusal('forever-backups', allowed) ?? '',
      /can't be deleted from forever-backups/,
    );
    // Not by prefix.
    assert.notEqual(deleteRefusal('app-backups-2', allowed), null);
  });

  it('allows nothing by default', () => {
    assert.match(deleteRefusal('app-backups', new Set()) ?? '', /allows none/);
  });
});

describe('confirmDeleted', () => {
  it('takes a delete that went through', async () => {
    await confirmDeleted(COPY, () => Promise.resolve({}));
  });

  it("takes a copy that isn't there", async () => {
    const missing = Object.assign(new Error('gone'), { name: 'NoSuchKey' });
    await confirmDeleted(COPY, () => Promise.reject(missing));
  });

  it('refuses to call a hidden copy deleted', async () => {
    await assert.rejects(
      confirmDeleted(COPY, () => Promise.resolve({ DeleteMarker: true })),
      NotDeletedError,
    );
  });

  it('passes on any other error', async () => {
    const denied = Object.assign(new Error('no'), { name: 'AccessDenied' });
    await assert.rejects(
      confirmDeleted(COPY, () => Promise.reject(denied)),
      denied,
    );
  });
});
