import { Inject, Injectable } from '@nestjs/common';
import { asc, eq } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import { albumItems, albums, items } from '@projects/janktm-db-schema';

/**
 * Items from before the album moved off Convex, by their old IDs (janktm's `legacy_id` column, which
 * the photos library doesn't know about).
 */
@Injectable()
export class LegacyItemsStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  /** Where an item from Convex is now, by its old ID. */
  public async byLegacyId(
    legacyId: string,
  ): Promise<{ itemId: string; albumId: string; albumSlug: string } | null> {
    const [found] = await this.db
      .select({ itemId: items.id, albumId: albums.id, albumSlug: albums.slug })
      .from(items)
      .innerJoin(albumItems, eq(albumItems.itemId, items.id))
      .innerJoin(albums, eq(albums.id, albumItems.albumId))
      .where(eq(items.legacyId, legacyId))
      // The one it was in first, if it's in more since.
      .orderBy(asc(albumItems.addedAt))
      .limit(1);
    return found ?? null;
  }
}
