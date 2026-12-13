import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import type { AlbumRole } from '@projects/memories-contracts';
import {
  albumMembers,
  type MemoriesAlbumRole,
} from '@projects/memories-db-schema';

export type MemberRow = typeof albumMembers.$inferSelect;

/** Who each album is shared with (`album_members`). */
@Injectable()
export class MembersStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  /** The album's owner first, then its members by when they were added. */
  public list(albumId: string): Promise<MemberRow[]> {
    return this.db
      .select()
      .from(albumMembers)
      .where(eq(albumMembers.albumId, albumId))
      .orderBy(
        sql`${albumMembers.role} = 'owner' desc`,
        asc(albumMembers.addedAt),
      );
  }

  /** What `userId` is to the album, if anything. */
  public async roleOf(
    albumId: string,
    userId: string,
  ): Promise<MemoriesAlbumRole | null> {
    const [row] = await this.db
      .select({ role: albumMembers.role })
      .from(albumMembers)
      .where(
        and(eq(albumMembers.albumId, albumId), eq(albumMembers.userId, userId)),
      );
    return row?.role ?? null;
  }

  /** Adds a member, or leaves someone already there as they are. Returns their row. */
  public async add(albumId: string, userId: string): Promise<MemberRow> {
    await this.db
      .insert(albumMembers)
      .values({ albumId, userId, role: 'member' })
      .onConflictDoNothing();
    const [row] = await this.db
      .select()
      .from(albumMembers)
      .where(
        and(eq(albumMembers.albumId, albumId), eq(albumMembers.userId, userId)),
      );
    if (!row) throw new Error(`Album ${albumId} is gone`);
    return row;
  }

  /** Removes a member (never the owner). Whether they were one. */
  public async remove(albumId: string, userId: string): Promise<boolean> {
    const removed = await this.db
      .delete(albumMembers)
      .where(
        and(
          eq(albumMembers.albumId, albumId),
          eq(albumMembers.userId, userId),
          eq(albumMembers.role, 'member'),
        ),
      )
      .returning({ userId: albumMembers.userId });
    return removed.length > 0;
  }
}

// The roles are written out in the db-schema and the contracts. This fails to compile when they
// drift (in either direction).
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
const assertSame = <T extends true>(): T | undefined => undefined;
assertSame<Same<MemoriesAlbumRole, AlbumRole>>();
