// Run with `nx test convex-app` (Node's built-in test runner; Node strips the types). Lives outside
// convex/ so Convex doesn't try to bundle it.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  MAX_DISPLAY_NAME_LENGTH,
  normalizeDisplayName,
} from '../convex/common/displayName.ts';

describe('normalizeDisplayName', () => {
  it('trims, and keeps it on one line', () => {
    assert.equal(
      normalizeDisplayName('  alice \n the  great '),
      'alice the great',
    );
  });

  it('treats a blank name as none', () => {
    for (const value of ['', '   ', '\n']) {
      assert.equal(normalizeDisplayName(value), null);
    }
  });

  it("refuses a name that's too long, once it's trimmed", () => {
    const longest = 'a'.repeat(MAX_DISPLAY_NAME_LENGTH);
    assert.equal(normalizeDisplayName(` ${longest} `), longest);
    assert.equal(normalizeDisplayName(`${longest}a`), undefined);
  });
});
