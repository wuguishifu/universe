// Run with `nx test memories-client` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { describeMove, describeStayed } from './move-items';

const mine = (id: string) => ({ id, canDelete: true });
const theirs = (id: string) => ({ id, canDelete: false });

describe('describeMove', () => {
  it('moves everything selected when the viewer may', () => {
    assert.deepEqual(describeMove([mine('a'), mine('b')]), {
      itemIds: ['a', 'b'],
      title: 'Move 2 items',
      body: "They'll leave this album for everyone in it.",
    });
  });

  it('leaves what someone else added, and says so', () => {
    const { itemIds, title, body } = describeMove([mine('a'), theirs('b')]);
    assert.deepEqual(itemIds, ['a']);
    assert.equal(title, 'Move 1 item');
    assert.match(body, /^It'll leave .* The other one was added/);
  });

  it('only explains when none are theirs to move', () => {
    const { itemIds, title } = describeMove([theirs('a')]);
    assert.deepEqual(itemIds, []);
    assert.equal(title, "You can't move this");
  });
});

describe('describeStayed', () => {
  const to = { title: '2022-06-12 Graduation' };

  it('says nothing when they all moved', () => {
    assert.equal(describeStayed({ moved: 3, duplicates: 0 }, to), null);
  });

  it('says which stayed', () => {
    assert.deepEqual(describeStayed({ moved: 3, duplicates: 1 }, to), {
      title: 'Moved 3 items',
      body: 'Graduation already had the other one, so it stayed here.',
    });
    assert.match(
      describeStayed({ moved: 1, duplicates: 2 }, to)?.body ?? '',
      /already had the other 2, so they stayed here/,
    );
  });

  it('says so when none moved', () => {
    assert.deepEqual(describeStayed({ moved: 0, duplicates: 2 }, to), {
      title: "They're already there",
      body: 'Graduation already has all of these, so nothing moved.',
    });
  });
});
