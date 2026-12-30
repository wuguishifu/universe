// Run with `nx test photos-library-web` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { albumHref, itemHref } from './paths';

describe('albumHref', () => {
  it('puts the album under the base path', () => {
    assert.equal(albumHref('/album', 'beach'), '/album/beach');
  });
});

describe('itemHref', () => {
  it('puts the item under its album', () => {
    assert.equal(itemHref('/albums', 'beach', 'abc'), '/albums/beach/abc');
  });
});
