// Run with `nx test memories-client` (Node's built-in test runner, with SWC).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { AlbumMember } from '@projects/memories-contracts';

import { describeAlbumDeletion } from './delete-album';

const owner: AlbumMember = { userId: 'alice', role: 'owner', addedAt: 0 };
const member: AlbumMember = { userId: 'bob', role: 'member', addedAt: 0 };

describe('describeAlbumDeletion', () => {
  it("says the owner's items stay in their library", () => {
    const body = describeAlbumDeletion({ itemCount: 3 }, [owner]);
    assert.match(body, /^What's in it isn't deleted: .* your library/);
  });

  it("says a shared album goes for everyone, and each item stays its uploader's", () => {
    const body = describeAlbumDeletion({ itemCount: 3 }, [owner, member]);
    assert.match(body, /^It'll be gone for everyone it's shared with\. /);
    assert.match(body, /the library of whoever uploaded it/);
  });

  it('says when there is nothing in it', () => {
    assert.equal(
      describeAlbumDeletion({ itemCount: 0 }, [owner]),
      "There's nothing in it.",
    );
  });
});
