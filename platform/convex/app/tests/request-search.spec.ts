// Run with `nx test convex-app` (Node's built-in test runner; Node strips the types).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { matchesSearch, pageOf } from '../convex/access/requestSearch.ts';

describe('matchesSearch', () => {
  const request = { email: 'frank@example.com', note: 'We play ARC Raiders' };

  it('looks in the email and the note, inside words and in any case', () => {
    for (const search of ['rank', 'EXAMPLE.com', 'arc raid', 'frank raiders']) {
      assert.ok(matchesSearch(request, search), search);
    }
  });

  it('needs every word', () => {
    assert.ok(!matchesSearch(request, 'frank fortnite'));
  });

  it('matches everything when empty or blank, and works without a note', () => {
    assert.ok(matchesSearch(request, ''));
    assert.ok(matchesSearch(request, '  '));
    assert.ok(matchesSearch({ email: 'jo@example.com' }, ' jo '));
    assert.ok(!matchesSearch({ email: 'jo@example.com' }, 'raiders'));
  });
});

describe('pageOf', () => {
  const items = [1, 2, 3, 4, 5];

  it('cuts out a page', () => {
    assert.deepEqual(pageOf(items, 2, 2), { page: 2, pages: 3, items: [3, 4] });
  });

  it('keeps to the pages there are', () => {
    assert.deepEqual(pageOf(items, 9, 2), { page: 3, pages: 3, items: [5] });
    for (const page of [0, -1, NaN]) {
      assert.equal(pageOf(items, page, 2).page, 1);
    }
    assert.deepEqual(pageOf([], 1, 2), { page: 1, pages: 1, items: [] });
  });
});
