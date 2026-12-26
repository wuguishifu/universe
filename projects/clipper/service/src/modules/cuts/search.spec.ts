// Run with `nx test clipper-service` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  containsPattern,
  fuseRankings,
  hasWords,
  toVectorLiteral,
} from './search.ts';

describe('fuseRankings', () => {
  it('puts what both lists found above what one list ranked first', () => {
    assert.deepEqual(
      fuseRankings(
        [
          ['words-only', 'both'],
          ['meaning-only', 'both'],
        ],
        10,
      ),
      ['both', 'words-only', 'meaning-only'],
    );
  });

  it('breaks ties by best rank, then by the earlier list', () => {
    assert.deepEqual(fuseRankings([['a', 'b'], ['c']], 10), ['a', 'c', 'b']);
  });

  it('keeps one list as it is, and stops at the limit', () => {
    assert.deepEqual(fuseRankings([['x', 'y', 'z'], []], 2), ['x', 'y']);
    assert.deepEqual(fuseRankings([[], []], 5), []);
  });
});

describe('toVectorLiteral', () => {
  it("writes pgvector's text form", () => {
    assert.equal(toVectorLiteral([0.5, -1, 0]), '[0.5,-1,0]');
  });

  it('refuses an empty vector and values pgvector can’t hold', () => {
    assert.throws(() => toVectorLiteral([]));
    assert.throws(() => toVectorLiteral([1, Number.NaN]));
    assert.throws(() => toVectorLiteral([Infinity]));
  });
});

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

describe('hasWords', () => {
  it('needs a letter or a number, in any script', () => {
    for (const q of ['ace', '1v5', '乌龟']) assert.equal(hasWords(q), true, q);
    for (const q of ['%', '" "', '?!']) assert.equal(hasWords(q), false, q);
  });
});
