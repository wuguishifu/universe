// Run with `nx test photos-library-core` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { slugify } from './slugs.ts';

describe('slugify', () => {
  it('makes URL-friendly slugs from folder names', () => {
    assert.equal(slugify('2022-06-12 GRADUATION!'), '2022-06-12-graduation');
    assert.equal(slugify("  Bo's   Café  "), 'bo-s-cafe');
    assert.equal(slugify('!!!'), 'album');
    assert.equal(slugify('a'.repeat(100)).length, 80);
  });
});
