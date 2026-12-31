import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  deleteOriginalCopy,
  deleteOriginalOfCutCopy,
  whyNotDeletable,
} from './delete-original';

describe('deleteOriginalCopy', () => {
  it('counts the cuts that stay', () => {
    assert.doesNotMatch(deleteOriginalCopy(0).description, /stay/);
    assert.match(
      deleteOriginalCopy(1).description,
      /The clip Clipper cut from it stays\.$/,
    );
    assert.match(
      deleteOriginalCopy(3).description,
      /The 3 clips Clipper cut from it stay\.$/,
    );
  });
});

describe('deleteOriginalOfCutCopy', () => {
  const end = (otherCutCount: number) =>
    deleteOriginalOfCutCopy(otherCutCount).description.split('. ').at(-1);

  it('says this clip stays, and any others', () => {
    assert.equal(end(0), 'This clip stays.');
    assert.equal(
      end(1),
      'This clip stays, and so does the other clip Clipper cut from it.',
    );
    assert.equal(
      end(2),
      'This clip stays, and so do the 2 other clips Clipper cut from it.',
    );
  });
});

describe('whyNotDeletable', () => {
  it('only lets a ready original be deleted', () => {
    assert.equal(whyNotDeletable('ready'), null);
    for (const status of ['processing', 'detecting', 'cutting'] as const) {
      assert.ok(whyNotDeletable(status));
    }
  });
});
