// Run with `nx test memories-client` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { describeAddition, describeNotAdded } from './add-items';

const mine = (id: string) => ({ id, canDelete: true });
const theirs = (id: string) => ({ id, canDelete: false });

describe('describeAddition', () => {
  it('adds everything selected when the viewer may', () => {
    assert.deepEqual(describeAddition([mine('a'), mine('b')]), {
      itemIds: ['a', 'b'],
      title: 'Add 2 items to an album',
      body: 'Everyone in the album will see them.',
    });
  });

  it('leaves what someone else uploaded, and says so', () => {
    const { itemIds, body } = describeAddition([mine('a'), theirs('b')]);
    assert.deepEqual(itemIds, ['a']);
    assert.match(body, /The other one was uploaded by someone else/);
    assert.deepEqual(describeAddition([theirs('a')]).itemIds, []);
  });
});

describe('describeNotAdded', () => {
  const to = { title: '2022-06-12 Graduation' };

  it('says nothing when they were all added', () => {
    assert.equal(describeNotAdded({ added: 3, duplicates: 0 }, to), null);
  });

  it('says which the album had', () => {
    assert.deepEqual(describeNotAdded({ added: 3, duplicates: 2 }, to), {
      title: 'Added 3 items',
      body: 'Graduation already had the other 2.',
    });
    assert.deepEqual(describeNotAdded({ added: 0, duplicates: 1 }, to), {
      title: "It's already there",
      body: 'Graduation already has this.',
    });
  });
});
