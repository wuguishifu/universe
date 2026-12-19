import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, gt, inArray, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import type { DerivativeKind } from '@libs/photos-library-contracts';

import { type AlbumAccess, InjectAlbumAccess } from '../access';
import type { S3Location } from '../common/album-types';
import { filesToDelete, type PendingDelete } from '../deletes/pending-deletes';
import { LibraryTables } from '../tables';

import { albumsOf, lockAlbums, takeOut } from './album-items';
import { STUCK_AFTER_MS } from './backups.store';
import { type DerivativeRow, isUuid, type ItemRow, type Tx } from './db';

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
    const { items, albumItems, columns } = this.t;
    const inAlbum = and(eq(albumItems.albumId, albumId), this.listed());
    const [rows, [counted]] = await Promise.all([
      this.db
        .select(columns.items)
        .from(items)
        .innerJoin(albumItems, eq(albumItems.itemId, items.id))
        .where(inAlbum)
        .orderBy(asc(items.takenAt), asc(items.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db
        .select({ total: count() })
        .from(items)
        .innerJoin(albumItems, eq(albumItems.itemId, items.id))
        .where(inAlbum),
    ]);
    return {
      items: await this.withDerivatives(rows),
      total: counted?.total ?? 0,
    };
  }

  /**
   * A listed item, with the items either side of it in an album's order, and how many come before
   * it there (for the page it's on). The album is the one with the slug `inAlbum` if it has the item
   * and `viewer` can see it, else the first they can see that the item was added to. Null if it isn't
   * listed, or isn't in an album they can see.
   */
  public async get(
    itemId: string,
    viewer: string,
    inAlbum?: string,
  ): Promise<{
    item: ItemRecord;
    albumId: string;
    prev: ItemRecord | null;
    next: ItemRecord | null;
    position: number;
  } | null> {
    if (!isUuid(itemId)) return null;
    const { items, albums, albumItems, columns } = this.t;
    const listed = this.listed();
    const [found] = await this.db
      .select({ item: columns.items, albumId: albumItems.albumId })
      .from(items)
      .innerJoin(albumItems, eq(albumItems.itemId, items.id))
      .innerJoin(albums, eq(albums.id, albumItems.albumId))
      .where(and(eq(items.id, itemId), listed, this.access.visibleTo(viewer)))
      .orderBy(
        ...(inAlbum === undefined ? [] : [desc(eq(albums.slug, inAlbum))]),
        asc(albumItems.addedAt),
        asc(albumItems.albumId),
      )
      .limit(1);
    if (!found) return null;
    const { item: row, albumId } = found;

    const around = and(eq(albumItems.albumId, albumId), listed);
    // Raw SQL takes no Date.
    const here = sql`(${row.takenAt.toISOString()}::timestamptz, ${row.id}::uuid)`;
    const before = sql`(${items.takenAt}, ${items.id}) < ${here}`;
    const after = sql`(${items.takenAt}, ${items.id}) > ${here}`;
    const [[prev], [next], [counted]] = await Promise.all([
      this.db
        .select(columns.items)
        .from(items)
        .innerJoin(albumItems, eq(albumItems.itemId, items.id))
        .where(and(around, before))
        .orderBy(desc(items.takenAt), desc(items.id))
        .limit(1),
      this.db
        .select(columns.items)
        .from(items)
        .innerJoin(albumItems, eq(albumItems.itemId, items.id))
        .where(and(around, after))
        .orderBy(asc(items.takenAt), asc(items.id))
        .limit(1),
      this.db
        .select({ position: count() })
        .from(items)
        .innerJoin(albumItems, eq(albumItems.itemId, items.id))
        .where(and(around, before)),
    ]);
    const [item, ...neighbors] = await this.withDerivatives(
      [row, prev, next].filter((r): r is ItemRow => r !== undefined),
    );
    if (!item) return null;
    return {
      item,
      albumId,
      prev: prev ? (neighbors.shift() ?? null) : null,
      next: next ? (neighbors.shift() ?? null) : null,
      position: counted?.position ?? 0,
    };
  }

  /**
   * Deletes these items of an album, listed or not, from every album they're in, and puts their files
   * in `pending_deletes`. Their backups' records stay. Returns how many there were (IDs that aren't
   * the album's items are skipped), the albums they were in, and the files to delete now: not an
   * original whose backup is still queued. Check that the viewer can see the album first.
   *
   * Null, with nothing deleted, if `viewer` didn't upload them all.
   */
  public async delete(
    albumId: string,
    itemIds: string[],
    viewer: string,
  ): Promise<{
    deleted: number;
    albumIds: string[];
    toDelete: PendingDelete[];
  } | null> {
    const ids = [...new Set(itemIds)].filter(isUuid);
    const { items, derivatives, itemBackups, pendingDeletes } = this.t;
    return await this.db.transaction(async (tx) => {
      // Locked first, so a job finishing now either has its derivatives found below, or finds the
      // item gone and deletes them itself.
      const rows = await this.lockItems(tx, albumId, ids);
      if (rows.length === 0) return { deleted: 0, albumIds: [], toDelete: [] };
      if (!areAllOf(rows, viewer)) return null;
      const found = rows.map((row) => row.id);
      const albumIds = await albumsOf(this.t, tx, found);
      await lockAlbums(this.t, tx, albumIds);

      const derivativeRows = await tx
        .select({
          itemId: derivatives.itemId,
          bucket: derivatives.bucket,
          key: derivatives.key,
        })
        .from(derivatives)
        .where(inArray(derivatives.itemId, found));
      const derivativesOf = new Map<string, S3Location[]>();
      for (const { itemId, bucket, key } of derivativeRows) {
        const others = derivativesOf.get(itemId) ?? [];
        derivativesOf.set(itemId, [...others, { bucket, key }]);
      }
      const queuedRows = await tx
        .select({ itemId: itemBackups.itemId })
        .from(itemBackups)
        .where(
          and(
            inArray(itemBackups.itemId, found),
            eq(itemBackups.status, 'queued'),
            gt(itemBackups.queuedAt, new Date(Date.now() - STUCK_AFTER_MS)),
          ),
        )
        // So a backup finishing now is either seen as over here, or saved after this commits, when
        // `DeletesService.backupOver` finds the original kept for it.
        .for('update');
      const backupQueued = new Set(queuedRows.map((row) => row.itemId));

      const files = rows.flatMap((row) =>
        filesToDelete({
          id: row.id,
          original: { bucket: row.originalBucket, key: row.originalKey },
          motion:
            row.motionBucket && row.motionKey
              ? { bucket: row.motionBucket, key: row.motionKey }
              : null,
          derivatives: derivativesOf.get(row.id) ?? [],
          backupQueued: backupQueued.has(row.id),
        }),
      );
      await tx.insert(pendingDeletes).values(files).onConflictDoNothing();
      await tx.delete(items).where(inArray(items.id, found));
      return {
        deleted: rows.length,
        albumIds,
        toDelete: files.filter((file) => file.backupItemId === null),
      };
    });
  }

  /**
   * Takes these items, listed or not, out of an album. They stay in any others, and stay their
   * uploader's. Returns how many there were: IDs that aren't the album's items are skipped. Check
   * that the viewer can see the album first.
   *
   * Null, with nothing taken out, if `viewer` didn't upload them all and doesn't own the album.
   */
  public async remove(
    albumId: string,
    itemIds: string[],
    viewer: string,
  ): Promise<{ removed: number } | null> {
    const ids = [...new Set(itemIds)].filter(isUuid);
    return await this.db.transaction(async (tx) => {
      const rows = await this.lockItems(tx, albumId, ids);
      if (rows.length === 0) return { removed: 0 };
      if (!areAllOf(rows, viewer) && !(await this.owns(tx, albumId, viewer))) {
        return null;
      }
      await lockAlbums(this.t, tx, [albumId]);
      await takeOut(
        this.t,
        tx,
        albumId,
        rows.map((row) => row.id),
      );
      return { removed: rows.length };
    });
  }

  /**
   * Moves these items of an album, listed or not, to another one; any others they're in keep them.
   * IDs that aren't the album's items are skipped, and so are files the other album already has,
   * which are returned as `duplicates`: they stay where they are. Check that the viewer can see both
   * albums first.
   *
   * Null, with nothing moved, if `viewer` didn't upload them all: nobody else can show them to
   * another album's members.
   */
  public async move(
    albumId: string,
    itemIds: string[],
    toAlbumId: string,
    viewer: string,
  ): Promise<{ moved: number; duplicates: string[] } | null> {
    const ids = [...new Set(itemIds)].filter(isUuid);
    const { items, albumItems } = this.t;
    return await this.db.transaction(async (tx) => {
      const rows = await this.lockItems(tx, albumId, ids);
      if (rows.length === 0) return { moved: 0, duplicates: [] };
      if (!areAllOf(rows, viewer)) return null;
      await lockAlbums(this.t, tx, [albumId, toAlbumId]);

      const there = await tx
        .select({
          checksum: items.checksumCrc64nvme,
          sizeBytes: items.originalSizeBytes,
        })
        .from(items)
        .innerJoin(albumItems, eq(albumItems.itemId, items.id))
        .where(
          and(
            eq(albumItems.albumId, toAlbumId),
            inArray(
              items.checksumCrc64nvme,
              rows.map((row) => row.checksumCrc64nvme),
            ),
          ),
        );
      const files = new Set(there.map((f) => `${f.checksum}:${f.sizeBytes}`));
      const isThere = (row: ItemRow) =>
        files.has(`${row.checksumCrc64nvme}:${row.originalSizeBytes}`);
      const duplicates = rows.filter(isThere).map((row) => row.id);
      const moving = rows.filter((row) => !isThere(row)).map((row) => row.id);
      if (moving.length === 0) return { moved: 0, duplicates };

      await takeOut(this.t, tx, albumId, moving);
      await tx
        .insert(albumItems)
        .values(moving.map((itemId) => ({ albumId: toAlbumId, itemId })));
      return { moved: moving.length, duplicates };
    });
  }

  /** Those of these items that are in the album, locked in order so two changes can't deadlock. */
  private async lockItems(
    tx: Tx,
    albumId: string,
    itemIds: string[],
  ): Promise<ItemRow[]> {
    if (itemIds.length === 0) return [];
    const { items, albumItems, columns } = this.t;
    const inAlbum = () =>
      tx
        .select({ itemId: albumItems.itemId })
        .from(albumItems)
        .where(
          and(
            eq(albumItems.albumId, albumId),
            inArray(albumItems.itemId, itemIds),
          ),
        );
    const locked = await tx
      .select(columns.items)
      .from(items)
      .where(inArray(items.id, inAlbum()))
      .orderBy(asc(items.id))
      .for('update');
    // Asked again: one could have left the album while this waited for its lock.
    const still = new Set((await inAlbum()).map((row) => row.itemId));
    return locked.filter((row) => still.has(row.id));
  }

  /** Whether `viewer` owns the album, so they can take out anyone's items. */
  private async owns(
    tx: Tx,
    albumId: string,
    viewer: string,
  ): Promise<boolean> {
    const owned = this.access.ownedBy?.(viewer);
    if (!owned) return false;
    const { albums } = this.t;
    const [album] = await tx
      .select({ id: albums.id })
      .from(albums)
      .where(and(eq(albums.id, albumId), owned));
    return album !== undefined;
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

function areAllOf(rows: ItemRow[], uploader: string): boolean {
  return rows.every((row) => row.uploadedBy === uploader);
}
