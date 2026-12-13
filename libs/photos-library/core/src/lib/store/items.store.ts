import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import type { DerivativeKind } from '@libs/photos-library-contracts';

import { type AlbumAccess, InjectAlbumAccess } from '../access';
import { LibraryTables } from '../tables';

import { type DerivativeRow, isUuid, type ItemRow } from './db';

/** A listed item and its derivatives, by kind. */
export type ItemRecord = ItemRow & {
  derivatives: Partial<Record<DerivativeKind, DerivativeRow>>;
};

@Injectable()
export class ItemsStore {
  constructor(
    @Inject(UNIVERSE_DB) private readonly db: UniverseDb,
    private readonly t: LibraryTables,
    @InjectAlbumAccess() private readonly access: AlbumAccess,
  ) {}

  /**
   * A page of an album's listed items, by when they were taken, then by ID (UUIDv7s sort by when
   * they were made), and how many it has in all. Check that the viewer can see the album first.
   */
  public async page(
    albumId: string,
    { page, pageSize }: { page: number; pageSize: number },
  ): Promise<{ items: ItemRecord[]; total: number }> {
    const { items, columns } = this.t;
    const inAlbum = and(eq(items.albumId, albumId), this.listed());
    const [rows, [counted]] = await Promise.all([
      this.db
        .select(columns.items)
        .from(items)
        .where(inAlbum)
        .orderBy(asc(items.takenAt), asc(items.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ total: count() }).from(items).where(inAlbum),
    ]);
    return {
      items: await this.withDerivatives(rows),
      total: counted?.total ?? 0,
    };
  }

  /**
   * A listed item, with the items either side of it in its album's order, and how many come before
   * it (for the page it's on). Null if it isn't listed, or `viewer` can't see its album.
   */
  public async get(
    itemId: string,
    viewer: string,
  ): Promise<{
    item: ItemRecord;
    prev: ItemRecord | null;
    next: ItemRecord | null;
    position: number;
  } | null> {
    if (!isUuid(itemId)) return null;
    const { items, albums, columns } = this.t;
    const listed = this.listed();
    const visible = this.access.visibleTo(viewer);
    const [row] = await this.db
      .select(columns.items)
      .from(items)
      .where(
        and(
          eq(items.id, itemId),
          listed,
          visible &&
            inArray(
              items.albumId,
              this.db.select({ id: albums.id }).from(albums).where(visible),
            ),
        ),
      );
    if (!row) return null;

    const inAlbum = and(eq(items.albumId, row.albumId), listed);
    // A row comparison, so the grid's index finds the neighbors directly. Raw SQL takes no Date.
    const here = sql`(${row.takenAt.toISOString()}::timestamptz, ${row.id}::uuid)`;
    const before = sql`(${items.takenAt}, ${items.id}) < ${here}`;
    const after = sql`(${items.takenAt}, ${items.id}) > ${here}`;
    const [[prev], [next], [counted]] = await Promise.all([
      this.db
        .select(columns.items)
        .from(items)
        .where(and(inAlbum, before))
        .orderBy(desc(items.takenAt), desc(items.id))
        .limit(1),
      this.db
        .select(columns.items)
        .from(items)
        .where(and(inAlbum, after))
        .orderBy(asc(items.takenAt), asc(items.id))
        .limit(1),
      this.db
        .select({ position: count() })
        .from(items)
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

  /** Items the album lists: those processed (`ready`). */
  private listed() {
    return sql`${this.t.items.status} = 'ready'`;
  }

  private async withDerivatives(rows: ItemRow[]): Promise<ItemRecord[]> {
    if (rows.length === 0) return [];
    const { derivatives, columns } = this.t;
    const derivativeRows = await this.db
      .select(columns.derivatives)
      .from(derivatives)
      .where(
        inArray(
          derivatives.itemId,
          rows.map((row) => row.id),
        ),
      );
    const byItem = new Map<string, ItemRecord['derivatives']>();
    for (const derivative of derivativeRows) {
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
