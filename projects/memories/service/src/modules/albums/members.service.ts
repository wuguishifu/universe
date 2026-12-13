import { Injectable } from '@nestjs/common';

import { AlbumApiError, AlbumEvents, isUuid } from '@libs/photos-library-core';
import type { AlbumMember } from '@projects/memories-contracts';

import { type MemberRow, MembersStore } from './members.store';

/**
 * Who an album is shared with, for a signed-in user (`viewer`). Only its owner adds and removes
 * members; a member can remove themselves. An album the viewer can't see is `not_found`.
 */
@Injectable()
export class MembersService {
  constructor(
    private readonly members: MembersStore,
    private readonly events: AlbumEvents,
  ) {}

  public async list(albumId: string, viewer: string): Promise<AlbumMember[]> {
    await this.roleOf(albumId, viewer);
    return (await this.members.list(albumId)).map(toMember);
  }

  public async add(
    albumId: string,
    userId: string,
    viewer: string,
  ): Promise<AlbumMember> {
    if ((await this.roleOf(albumId, viewer)) !== 'owner') {
      throw notOwner();
    }
    const member = await this.members.add(albumId, userId);
    // Their album list has it now.
    this.events.albumsChanged(albumId);
    return toMember(member);
  }

  public async remove(
    albumId: string,
    userId: string,
    viewer: string,
  ): Promise<void> {
    const viewerRole = await this.roleOf(albumId, viewer);
    if (userId !== viewer && viewerRole !== 'owner') throw notOwner();
    if ((await this.members.roleOf(albumId, userId)) === 'owner') {
      throw new AlbumApiError(
        409,
        'owner',
        "An album's owner can't be removed",
      );
    }
    if (await this.members.remove(albumId, userId)) {
      this.events.albumsChanged(albumId);
    }
  }

  /** The viewer's role, or not_found for an album they can't see. */
  private async roleOf(albumId: string, viewer: string) {
    const role = isUuid(albumId)
      ? await this.members.roleOf(albumId, viewer)
      : null;
    if (!role) throw new AlbumApiError(404, 'not_found', `No album ${albumId}`);
    return role;
  }
}

function notOwner(): AlbumApiError {
  return new AlbumApiError(
    403,
    'not_owner',
    "Only the album's owner can do that",
  );
}

function toMember(row: MemberRow): AlbumMember {
  return {
    userId: row.userId,
    role: row.role,
    addedAt: row.addedAt.getTime(),
  };
}
