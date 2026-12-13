// Run with `nx test photos-library-web` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { albumHref, itemHref } from './paths';

describe('albumHref', () => {
  it('leaves page 1 off', () => {
    assert.equal(albumHref('/album', 'beach'), '/album/beach');
    assert.equal(albumHref('/albums', 'beach', 1), '/albums/beach');
  });

  it('adds later pages as ?page=', () => {
    assert.equal(albumHref('/album', 'beach', 3), '/album/beach?page=3');
  });
});

describe('itemHref', () => {
  it('puts the item under its album', () => {
    assert.equal(itemHref('/albums', 'beach', 'abc'), '/albums/beach/abc');
  });
});
