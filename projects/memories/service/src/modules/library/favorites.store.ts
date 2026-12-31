import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import { isUuid } from '@libs/photos-library-core';
import { favorites, items } from '@projects/memories-db-schema';

/** Holds for the items that are `userId`'s favorites, for the library's `LibraryFilter`. */
export function isFavoriteOf(userId: string): SQL {
  return sql`exists (select 1 from ${favorites} where ${and(
    eq(favorites.itemId, items.id),
    eq(favorites.userId, userId),
  )})`;
}

/** Which items of their own library people marked as favorites. */
@Injectable()
export class FavoritesStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  /** All of `userId`'s, but not those still being processed, which nothing shows. */
  public async ids(userId: string): Promise<string[]> {
    const rows = await this.db
      .select({ itemId: favorites.itemId })
      .from(favorites)
      .innerJoin(items, eq(items.id, favorites.itemId))
      .where(and(eq(favorites.userId, userId), eq(items.status, 'ready')));
    return rows.map((row) => row.itemId);
  }

  /**
   * Makes these items `userId`'s favorites, or not. IDs that aren't items are skipped. Returns how many
   * that changed, or null, with nothing changed, if they didn't upload them all.
   */
  public async set(
    itemIds: string[],
    favorite: boolean,
    userId: string,
  ): Promise<number | null> {
    const ids = [...new Set(itemIds)].filter(isUuid);
    return await this.db.transaction(async (tx) => {
      const found = await tx
        .select({ itemId: items.id, uploadedBy: items.uploadedBy })
        .from(items)
        .where(inArray(items.id, ids))
        .orderBy(asc(items.id))
        // Only so they aren't deleted meanwhile.
        .for('key share');
      if (found.some((item) => item.uploadedBy !== userId)) return null;
      if (found.length === 0) return 0;
      const changed = favorite
        ? await tx
            .insert(favorites)
            .values(found.map(({ itemId }) => ({ userId, itemId })))
            .onConflictDoNothing()
            .returning({ itemId: favorites.itemId })
        : await tx
            .delete(favorites)
            .where(
              and(
                eq(favorites.userId, userId),
                inArray(
                  favorites.itemId,
                  found.map(({ itemId }) => itemId),
                ),
              ),
            )
            .returning({ itemId: favorites.itemId });
      return changed.length;
    });
  }
}
