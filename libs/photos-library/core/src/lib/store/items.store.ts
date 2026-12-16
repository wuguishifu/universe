import { Inject, Injectable } from '@nestjs/common';
import { and, asc, count, desc, eq, gt, inArray, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import type { DerivativeKind } from '@libs/photos-library-contracts';

import { type AlbumAccess, InjectAlbumAccess } from '../access';
import type { S3Location } from '../common/album-types';
import { filesToDelete, type PendingDelete } from '../deletes/pending-deletes';
import { LibraryTables } from '../tables';

import { STUCK_AFTER_MS } from './backups.store';
import {
  type DerivativeRow,
  isUniqueViolation,
  isUuid,
  type ItemRow,
  type Tx,
} from './db';

/** A listed item and its derivatives, by kind. */
export type ItemRecord = ItemRow & {
  derivatives: Partial<Record<DerivativeKind, DerivativeRow>>;
};

/** How many times a move starts over when uploads keep adding what it's moving. */
const MOVE_ATTEMPTS = 3;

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

  /**
   * Deletes these items of an album, listed or not, and puts their files in `pending_deletes`.
   * Their backups' records stay. Returns how many there were (IDs that aren't the album's items are
   * skipped) and the files to delete now: not an original whose backup is still queued. Check that
   * the viewer can see the album first.
   *
   * Null, with nothing deleted, if `viewer` can't delete them all: they didn't upload one, and
   * don't own the album.
   */
  public async delete(
    albumId: string,
    itemIds: string[],
    viewer: string,
  ): Promise<{ deleted: number; toDelete: PendingDelete[] } | null> {
    const ids = [...new Set(itemIds)].filter(isUuid);
    if (ids.length === 0) return { deleted: 0, toDelete: [] };
    const { items, derivatives, itemBackups, pendingDeletes, columns } = this.t;
    return await this.db.transaction(async (tx) => {
      // Locked first, so a job finishing now either has its derivatives found below, or finds the
      // item gone and deletes them itself. In order, so two overlapping deletes can't deadlock.
      const rows = await tx
        .select(columns.items)
        .from(items)
        .where(and(eq(items.albumId, albumId), inArray(items.id, ids)))
        .orderBy(asc(items.id))
        .for('update');
      if (rows.length === 0) return { deleted: 0, toDelete: [] };
      if (!(await this.canRemove(tx, albumId, rows, viewer))) return null;
      const found = rows.map((row) => row.id);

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
        toDelete: files.filter((file) => file.backupItemId === null),
      };
    });
  }

  /**
   * Moves these items of an album, listed or not, to another one. Their files, and who uploaded
   * them, stay as they are. IDs that aren't the album's items are skipped, and so are files the
   * other album already has, which are returned as `duplicates`: they stay where they are. Check that
   * the viewer can see both albums first.
   *
   * Null, with nothing moved, if `viewer` can't take them all out of the album: they didn't upload
   * one, and don't own it.
   */
  public async move(
    albumId: string,
    itemIds: string[],
    toAlbumId: string,
    viewer: string,
  ): Promise<{ moved: number; duplicates: string[] } | null> {
    const ids = [...new Set(itemIds)].filter(isUuid);
    if (ids.length === 0) return { moved: 0, duplicates: [] };
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.db.transaction((tx) =>
          this.moveIn(tx, albumId, ids, toAlbumId, viewer),
        );
      } catch (error) {
        // An upload put one of these files in the other album after they were compared: next time
        // it's seen as a duplicate.
        if (!isUniqueViolation(error) || attempt === MOVE_ATTEMPTS) throw error;
      }
    }
  }

  private async moveIn(
    tx: Tx,
    albumId: string,
    ids: string[],
    toAlbumId: string,
    viewer: string,
  ): Promise<{ moved: number; duplicates: string[] } | null> {
    const { albums, items, columns } = this.t;
    const rows = await tx
      .select(columns.items)
      .from(items)
      .where(and(eq(items.albumId, albumId), inArray(items.id, ids)))
      .orderBy(asc(items.id))
      .for('update');
    if (rows.length === 0) return { moved: 0, duplicates: [] };
    if (!(await this.canRemove(tx, albumId, rows, viewer))) return null;
    // Moving an item touches both albums (a trigger). Locked in order, and after the items as
    // everything else does, so two moves in opposite directions can't deadlock.
    await tx
      .select({ id: albums.id })
      .from(albums)
      .where(inArray(albums.id, [albumId, toAlbumId]))
      .orderBy(asc(albums.id))
      .for('no key update');

    const there = await tx
      .select({
        checksum: items.checksumCrc64nvme,
        sizeBytes: items.originalSizeBytes,
      })
      .from(items)
      .where(
        and(
          eq(items.albumId, toAlbumId),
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

    await tx
      .update(items)
      .set({ albumId: toAlbumId })
      .where(inArray(items.id, moving));
    // An album's cover is one of its own items.
    await tx
      .update(albums)
      .set({ coverItemId: null })
      .where(and(eq(albums.id, albumId), inArray(albums.coverItemId, moving)));
    return { moved: moving.length, duplicates };
  }

  /** Whether `viewer` may take all of these out of their album: they uploaded them, or own it. */
  private async canRemove(
    tx: Tx,
    albumId: string,
    rows: ItemRow[],
    viewer: string,
  ): Promise<boolean> {
    if (rows.every((row) => row.uploadedBy === viewer)) return true;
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
