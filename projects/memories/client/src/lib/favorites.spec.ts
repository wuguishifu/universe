// Run with `nx test memories-client` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { describeFavoriting, withChanges } from './favorites';

const mine = (id: string) => ({ id, canDelete: true });
const theirs = (id: string) => ({ id, canDelete: false });

describe('withChanges', () => {
  it('makes changes in order, so the last one to an item wins', () => {
    const favorites = withChanges(
      ['a', 'b'],
      [
        { itemIds: ['b', 'c'], favorite: false },
        { itemIds: ['c', 'd'], favorite: true },
        { itemIds: ['d'], favorite: false },
      ],
    );
    assert.deepEqual([...favorites], ['a', 'c']);
  });
});

describe('describeFavoriting', () => {
  it('makes them all favorites unless they all are, without asking', () => {
    const some = describeFavoriting([mine('a'), mine('b')], new Set(['a']));
    assert.deepEqual(some.itemIds, ['a', 'b']);
    assert.equal(some.favorite, true);
    assert.equal(some.asks, false);

    const all = describeFavoriting([mine('a')], new Set(['a', 'b']));
    assert.equal(all.favorite, false);
    assert.equal(all.asks, false);
    assert.equal(all.title, 'Remove 1 item from your favorites?');
  });

  it('leaves what someone else uploaded, and says so first', () => {
    const plan = describeFavoriting(
      [mine('a'), theirs('b'), theirs('c')],
      new Set(['a']),
    );
    assert.deepEqual(plan.itemIds, ['a']);
    assert.equal(plan.favorite, false);
    assert.equal(plan.asks, true);
    assert.match(plan.body, /The other 2 were uploaded by someone else/);
  });

  it('only explains when none are theirs', () => {
    const { itemIds, asks, title } = describeFavoriting(
      [theirs('a')],
      new Set(),
    );
    assert.deepEqual(itemIds, []);
    assert.equal(asks, true);
    assert.equal(title, "You can't favorite this");
  });
});
