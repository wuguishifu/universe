// Run with `nx test janktm-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { partitionDeletable } from './deletable.ts';

const BUCKETS = { originals: 'janktm-album', derived: 'janktm-album-derived' };

describe('partitionDeletable', () => {
  it("deletes uploaded originals and what's made from them", () => {
    const objects = [
      { bucket: 'janktm-album', key: '.uploads/a/u1/IMG_1.HEIC' },
      { bucket: 'janktm-album-derived', key: 'item1/thumb.webp' },
    ];
    assert.deepEqual(partitionDeletable(objects, BUCKETS), {
      deletable: objects,
      refused: [],
    });
  });

  it('never deletes an imported original, or anything in another bucket', () => {
    const imported = {
      bucket: 'janktm-album',
      key: "2022-06-12 GRADUATION!/Bo's Uploads/IMG_5974.HEIC",
    };
    const elsewhere = { bucket: 'janktm-album-backups', key: '.uploads/a/b' };
    const lookalike = { bucket: 'janktm-album', key: 'x/.uploads/a/b' };
    assert.deepEqual(
      partitionDeletable([imported, elsewhere, lookalike], BUCKETS),
      { deletable: [], refused: [imported, elsewhere, lookalike] },
    );
  });
});
