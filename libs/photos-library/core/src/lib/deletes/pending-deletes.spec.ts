// Run with `nx test photos-library-core` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { deleteJobId, filesToDelete } from './pending-deletes.ts';

const original = { bucket: 'originals', key: '.uploads/a/u/IMG_1.HEIC' };
const motion = { bucket: 'originals', key: '.uploads/a/u/IMG_1.MOV' };
const thumb = { bucket: 'derived', key: 'item/thumb.webp' };

describe('filesToDelete', () => {
  it("takes the original, a Live Photo's video and every derivative", () => {
    assert.deepEqual(
      filesToDelete({
        id: 'item',
        original,
        motion,
        derivatives: [thumb],
        backupQueued: false,
      }),
      [original, motion, thumb].map((o) => ({ ...o, backupItemId: null })),
    );
  });

  it('holds only the original for a queued backup', () => {
    assert.deepEqual(
      filesToDelete({
        id: 'item',
        original,
        motion: null,
        derivatives: [thumb],
        backupQueued: true,
      }),
      [
        { ...original, backupItemId: 'item' },
        { ...thumb, backupItemId: null },
      ],
    );
  });
});

describe('deleteJobId', () => {
  it('is the same for the same object, and has no colon', () => {
    const object = { bucket: 'b', key: 'a:b/c' };
    assert.equal(deleteJobId(object), deleteJobId({ ...object }));
    assert.ok(!deleteJobId(object).includes(':'));
  });

  it('tells buckets and keys apart', () => {
    assert.notEqual(
      deleteJobId({ bucket: 'a', key: 'b/c' }),
      deleteJobId({ bucket: 'a/b', key: 'c' }),
    );
  });
});
