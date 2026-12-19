// Run with `nx test memories-client` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { describeDeletion } from './delete-items';

const mine = (id: string) => ({ id, canDelete: true });
const theirs = (id: string) => ({ id, canDelete: false });

describe('describeDeletion', () => {
  it('deletes everything selected when the viewer may', () => {
    assert.deepEqual(describeDeletion([mine('a'), mine('b')]), {
      itemIds: ['a', 'b'],
      title: 'Delete 2 items?',
      body: "They'll be gone from every album, for everyone. You can't undo this.",
    });
  });

  it('leaves what someone else added, and says so', () => {
    const one = describeDeletion([mine('a'), theirs('b')]);
    assert.deepEqual(one.itemIds, ['a']);
    assert.equal(one.title, 'Delete 1 item?');
    assert.match(one.body, /^It'll be gone .* The other one was added/);

    const more = describeDeletion([mine('a'), theirs('b'), theirs('c')]);
    assert.match(more.body, /The other 2 were added by someone else/);
  });

  it('only explains when none are theirs to delete', () => {
    const { itemIds, title } = describeDeletion([theirs('a'), theirs('b')]);
    assert.deepEqual(itemIds, []);
    assert.equal(title, "You can't delete these");
  });
});
