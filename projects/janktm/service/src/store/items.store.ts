import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import type { DerivativeKind } from '@projects/janktm-contracts';
import {
  albumAlbums,
  albumDerivatives,
  albumItems,
} from '@projects/janktm-db-schema';

import { type DerivativeRow, isUuid, type ItemRow } from './db';

/** A listed item and its derivatives, by kind. */
export type ItemRecord = ItemRow & {
  derivatives: Partial<Record<DerivativeKind, DerivativeRow>>;
};

const listed = sql`${albumItems.status} = 'ready'`;

@Injectable()
export class ItemsStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  /**
   * A page of an album's listed items, by when they were taken, then by ID (UUIDv7s sort by when
   * they were made), and how many it has in all.
   */
  public async page(
    albumId: string,
    { page, pageSize }: { page: number; pageSize: number },
  ): Promise<{ items: ItemRecord[]; total: number }> {
    const inAlbum = and(eq(albumItems.albumId, albumId), listed);
    const [rows, [counted]] = await Promise.all([
      this.db
        .select()
        .from(albumItems)
        .where(inAlbum)
        .orderBy(asc(albumItems.takenAt), asc(albumItems.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ total: count() }).from(albumItems).where(inAlbum),
    ]);
    return {
      items: await this.withDerivatives(rows),
      total: counted?.total ?? 0,
    };
  }

  /**
   * A listed item, with the items either side of it in its album's order, and how many come before
   * it (for the page it's on). Null if it isn't listed.
   */
  public async get(itemId: string): Promise<{
    item: ItemRecord;
    prev: ItemRecord | null;
    next: ItemRecord | null;
    position: number;
  } | null> {
    if (!isUuid(itemId)) return null;
    const [row] = await this.db
      .select()
      .from(albumItems)
      .where(and(eq(albumItems.id, itemId), listed));
    if (!row) return null;

    const inAlbum = and(eq(albumItems.albumId, row.albumId), listed);
    // A row comparison, so the grid's index finds the neighbors directly. Raw SQL takes no Date.
    const here = sql`(${row.takenAt.toISOString()}::timestamptz, ${row.id}::uuid)`;
    const before = sql`(${albumItems.takenAt}, ${albumItems.id}) < ${here}`;
    const after = sql`(${albumItems.takenAt}, ${albumItems.id}) > ${here}`;
    const [[prev], [next], [counted]] = await Promise.all([
      this.db
        .select()
        .from(albumItems)
        .where(and(inAlbum, before))
        .orderBy(desc(albumItems.takenAt), desc(albumItems.id))
        .limit(1),
      this.db
        .select()
        .from(albumItems)
        .where(and(inAlbum, after))
        .orderBy(asc(albumItems.takenAt), asc(albumItems.id))
        .limit(1),
      this.db
        .select({ position: count() })
        .from(albumItems)
        .where(and(inAlbum, before)),
    ]);
    const [item, ...neighbors] = await this.withDerivatives(
      [row, prev, next].filter((r): r is ItemRow => r !== undefined),
    );
    if (!item) return null;
    return {
      item,
      prev: prev ? (neighbors.shift() ?? null) : null,
      next: next ? (neighbors.shift() ?? null) : null,
      position: counted?.position ?? 0,
    };
  }

  /** Where an item from Convex is now, by its old ID. */
  public async byLegacyId(
    legacyId: string,
  ): Promise<{ itemId: string; albumSlug: string } | null> {
    const [found] = await this.db
      .select({ itemId: albumItems.id, albumSlug: albumAlbums.slug })
      .from(albumItems)
      .innerJoin(albumAlbums, eq(albumAlbums.id, albumItems.albumId))
      .where(eq(albumItems.legacyId, legacyId));
    return found ?? null;
  }

  private async withDerivatives(rows: ItemRow[]): Promise<ItemRecord[]> {
    if (rows.length === 0) return [];
    const derivatives = await this.db
      .select()
      .from(albumDerivatives)
      .where(
        inArray(
          albumDerivatives.itemId,
          rows.map((row) => row.id),
        ),
      );
    const byItem = new Map<string, ItemRecord['derivatives']>();
    for (const derivative of derivatives) {
      const kinds = byItem.get(derivative.itemId) ?? {};
      kinds[derivative.kind] = derivative;
      byItem.set(derivative.itemId, kinds);
    }
    return rows.map((row) => ({
      ...row,
      derivatives: byItem.get(row.id) ?? {},
    }));
  }
}
