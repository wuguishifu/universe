// Run with `nx test memories-client` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { describeRemoval } from './remove-items';

const mine = (id: string) => ({ id, canDelete: true });
const theirs = (id: string) => ({ id, canDelete: false });

describe('describeRemoval', () => {
  it('lets a member take out only what they uploaded', () => {
    const member = { isOwner: false };
    const some = describeRemoval([mine('a'), theirs('b')], member);
    assert.deepEqual(some.itemIds, ['a']);
    assert.match(some.body, /It stays in your library\. The other one was/);
    const none = describeRemoval([theirs('a'), theirs('b')], member);
    assert.deepEqual(none.itemIds, []);
    assert.equal(none.title, "You can't remove these");
  });

  it('lets the owner take out anything, and says where it stays', () => {
    const owner = { isOwner: true };
    const both = describeRemoval([mine('a'), theirs('b')], owner);
    assert.deepEqual(both.itemIds, ['a', 'b']);
    assert.equal(both.title, 'Remove 2 items from this album?');
    assert.match(both.body, /Each stays in the library of whoever uploaded it/);
    assert.match(
      describeRemoval([theirs('a')], owner).body,
      /It stays in the library of whoever uploaded it\.$/,
    );
  });
});
