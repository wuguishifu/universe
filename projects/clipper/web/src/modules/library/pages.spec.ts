// Run with `nx test clipper-web` (Node's built-in test runner).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { pageLinks, parsePage } from './pages.ts';

describe('parsePage', () => {
  it('reads a whole page number', () => {
    assert.equal(parsePage('7'), 7);
  });

  it('falls back to the first page for anything else', () => {
    for (const value of [null, '', '0', '-2', '1.5', 'abc', '1e400']) {
      assert.equal(parsePage(value), 1, String(value));
    }
  });
});

describe('pageLinks', () => {
  it('shows every page when there are few', () => {
    assert.deepEqual(pageLinks(1, 1), [1]);
    assert.deepEqual(pageLinks(2, 3), [1, 2, 3]);
  });

  it('keeps the first and last pages and the neighbours of the current one', () => {
    assert.deepEqual(pageLinks(8, 42), [
      1,
      'ellipsis',
      7,
      8,
      9,
      'ellipsis',
      42,
    ]);
  });

  it('shows a single missing page rather than an ellipsis', () => {
    assert.deepEqual(pageLinks(3, 42), [1, 2, 3, 4, 'ellipsis', 42]);
    assert.deepEqual(pageLinks(40, 42), [1, 'ellipsis', 39, 40, 41, 42]);
  });

  it('starts and ends at the edges', () => {
    assert.deepEqual(pageLinks(1, 42), [1, 2, 'ellipsis', 42]);
    assert.deepEqual(pageLinks(42, 42), [1, 'ellipsis', 41, 42]);
  });
});
