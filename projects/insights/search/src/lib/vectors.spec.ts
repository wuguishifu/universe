// Run with `nx test insights-search` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { toVectorLiteral } from './vectors.ts';

describe('toVectorLiteral', () => {
  it("writes pgvector's text form", () => {
    assert.equal(toVectorLiteral([0.5, -1, 2e-7]), '[0.5,-1,2e-7]');
  });

  it('rejects values pgvector would', () => {
    assert.throws(() => toVectorLiteral([]), /at least one/);
    assert.throws(() => toVectorLiteral([1, Number.NaN]), /NaN/);
    assert.throws(() => toVectorLiteral([Infinity]), /Infinity/);
  });
});
