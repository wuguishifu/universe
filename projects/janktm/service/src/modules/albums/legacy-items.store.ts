import { Inject, Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import { albums, items } from '@projects/janktm-db-schema';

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
      .innerJoin(albums, eq(albums.id, items.albumId))
      .where(eq(items.legacyId, legacyId));
    return found ?? null;
  }
}
