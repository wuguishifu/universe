// Run with `nx test memories-client` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { AlbumMember } from '@projects/memories-contracts';

import { describeSharing, type Person } from './sharing';

const owner: AlbumMember = { userId: 'alice', role: 'owner', addedAt: 1 };
const member: AlbumMember = { userId: 'bob', role: 'member', addedAt: 2 };
/** A member whose memories grant was taken away. */
const former: AlbumMember = { userId: 'dave', role: 'member', addedAt: 3 };

const people: Person[] = [
  { userId: 'alice', name: 'Alice', email: 'alice@example.com' },
  { userId: 'bob', name: 'bob@example.com', email: 'bob@example.com' },
  { userId: 'charlie', name: 'Charlie', email: 'charlie@example.com' },
];

describe('describeSharing', () => {
  it('lets the owner remove members and add everyone else', () => {
    const sharing = describeSharing([owner, member, former], people, 'alice');
    assert.equal(sharing.isOwner, true);
    assert.deepEqual(
      sharing.rows.map(({ name, isViewer, canRemove, canLeave }) => ({
        name,
        isViewer,
        canRemove,
        canLeave,
      })),
      [
        { name: 'Alice', isViewer: true, canRemove: false, canLeave: false },
        {
          name: 'bob@example.com',
          isViewer: false,
          canRemove: true,
          canLeave: false,
        },
        {
          name: 'Someone without access',
          isViewer: false,
          canRemove: true,
          canLeave: false,
        },
      ],
    );
    assert.deepEqual(
      sharing.addable.map((person) => person.userId),
      ['charlie'],
    );
  });

  it('lets a member leave, and nothing else', () => {
    const sharing = describeSharing([owner, member], people, 'bob');
    assert.equal(sharing.isOwner, false);
    assert.deepEqual(
      sharing.rows.map(({ canRemove, canLeave }) => ({ canRemove, canLeave })),
      [
        { canRemove: false, canLeave: false },
        { canRemove: false, canLeave: true },
      ],
    );
  });
});
