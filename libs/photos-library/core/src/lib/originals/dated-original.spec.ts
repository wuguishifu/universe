// Run with `nx test photos-library-core` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { MAX_DATED_BYTES, mayLackDate } from './dated-original.ts';

describe('mayLackDate', () => {
  const item = {
    takenAtSource: 'sidecar',
    format: 'jpeg',
    sizeBytes: 1000,
  } as const;

  it("is set when the item's date came from beside the file", () => {
    assert.equal(mayLackDate(item), true);
    assert.equal(mayLackDate({ ...item, takenAtSource: 'filename' }), true);
  });

  it("isn't when the file has a date, or the item's is a guess", () => {
    for (const takenAtSource of [
      'metadata',
      'metadataLocal',
      'mvhd',
      'folder',
      'lastModified',
    ] as const) {
      assert.equal(mayLackDate({ ...item, takenAtSource }), false);
    }
  });

  it("isn't for a file that can't be given one", () => {
    for (const format of ['heic', 'gif', 'bmp', undefined] as const) {
      assert.equal(mayLackDate({ ...item, format }), false);
    }
    const sizeBytes = MAX_DATED_BYTES + 1;
    assert.equal(mayLackDate({ ...item, sizeBytes }), false);
  });
});
