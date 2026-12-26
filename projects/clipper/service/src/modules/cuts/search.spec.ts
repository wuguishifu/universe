// Run with `nx test clipper-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { containsPattern } from './search.ts';

describe('containsPattern', () => {
  it('matches the text anywhere', () => {
    assert.equal(containsPattern('bri'), '%bri%');
    assert.equal(containsPattern('that bridge'), '%that bridge%');
  });

  it("escapes what ILIKE would take as wildcards, so they're matched as typed", () => {
    assert.equal(containsPattern('100%'), '%100\\%%');
    assert.equal(containsPattern('a_b'), '%a\\_b%');
    assert.equal(containsPattern('c:\\x'), '%c:\\\\x%');
  });
});
