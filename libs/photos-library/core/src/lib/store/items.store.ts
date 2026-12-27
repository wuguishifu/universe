import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gt,
  inArray,
  not,
  notExists,
  or,
  sql,
} from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import type { DerivativeKind } from '@libs/photos-library-contracts';

import { type AlbumAccess, InjectAlbumAccess } from '../access';
import type { S3Location } from '../common/album-types';
import { PHOTOS_LIBRARY_OPTIONS, type PhotosLibraryOptions } from '../config';
import { filesToDelete, type PendingDelete } from '../deletes/pending-deletes';
import { LibraryTables } from '../tables';

import { albumsOf, lockAlbums, takeOut } from './album-items';
import { STUCK_AFTER_MS } from './backups.store';
import { type DerivativeRow, isUuid, type ItemRow, type Tx } from './db';

/** A listed item and its derivatives, by kind. */
export type ItemRecord = ItemRow & {
  derivatives: Partial<Record<DerivativeKind, DerivativeRow>>;
};

/** An item, with the ones either side of it in a list, and how many come before it there. */
export type PlacedItem = {
  item: ItemRecord;
  prev: ItemRecord | null;
  next: ItemRecord | null;
  position: number;
};

/** What was deleted: see `ItemsStore.delete`. */
export type DeletedItems = {
  deleted: number;
  albumIds: string[];
  toDelete: PendingDelete[];
};

@Injectable()
export class ItemsStore {
  constructor(
    @Inject(UNIVERSE_DB) private readonly db: UniverseDb,
    private readonly t: LibraryTables,
    @InjectAlbumAccess() private readonly access: AlbumAccess,
    @Inject(PHOTOS_LIBRARY_OPTIONS)
    private readonly options: PhotosLibraryOptions,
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
  ): Promise<(PlacedItem & { albumId: string }) | null> {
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
    const here = placeOf(row);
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
    const placed = await this.placed(row, prev, next, counted?.position);
    return placed && { ...placed, albumId };
  }

  /**
   * A page of the listed items `uploader` uploaded, whichever albums they're in, newest first by when
   * they were taken, and how many there are in all. With `unfiled`, only those in no album, nor
   * anywhere else the app keeps them (`filedElsewhere`).
   */
  public async libraryPage(
    uploader: string,
    {
      page,
      pageSize,
      unfiled,
    }: { page: number; pageSize: number; unfiled: boolean },
  ): Promise<{ items: ItemRecord[]; total: number }> {
    const { items, columns } = this.t;
    const inLibrary = this.inLibrary(uploader, unfiled);
    const [rows, [counted]] = await Promise.all([
      this.db
        .select(columns.items)
        .from(items)
        .where(inLibrary)
        .orderBy(desc(items.takenAt), desc(items.id))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ total: count() }).from(items).where(inLibrary),
    ]);
    return {
      items: await this.withDerivatives(rows),
      total: counted?.total ?? 0,
    };
  }

  /**
   * A listed item `uploader` uploaded, placed in `libraryPage`'s order, and the albums it's in that
   * they can see. With `unfiled`, it's placed among those, even if it isn't one itself (it was just
   * added to an album, say). Null if it isn't listed or isn't theirs.
   */
  public async libraryItem(
    itemId: string,
    uploader: string,
    { unfiled }: { unfiled: boolean },
  ): Promise<
    | (PlacedItem & { albums: { id: string; slug: string; title: string }[] })
    | null
  > {
    if (!isUuid(itemId)) return null;
    const { items, albums, albumItems, columns } = this.t;
    const [row] = await this.db
      .select(columns.items)
      .from(items)
      .where(and(eq(items.id, itemId), this.inLibrary(uploader, false)));
    if (!row) return null;

    const inLibrary = this.inLibrary(uploader, unfiled);
    const here = placeOf(row);
    const newer = sql`(${items.takenAt}, ${items.id}) > ${here}`;
    const older = sql`(${items.takenAt}, ${items.id}) < ${here}`;
    const [[prev], [next], [counted], inAlbums] = await Promise.all([
      this.db
        .select(columns.items)
        .from(items)
        .where(and(inLibrary, newer))
        .orderBy(asc(items.takenAt), asc(items.id))
        .limit(1),
      this.db
        .select(columns.items)
        .from(items)
        .where(and(inLibrary, older))
        .orderBy(desc(items.takenAt), desc(items.id))
        .limit(1),
      this.db
        .select({ position: count() })
        .from(items)
        .where(and(inLibrary, newer)),
      this.db
        .select({ id: albums.id, slug: albums.slug, title: albums.title })
        .from(albums)
        .innerJoin(albumItems, eq(albumItems.albumId, albums.id))
        .where(
          and(eq(albumItems.itemId, row.id), this.access.visibleTo(uploader)),
        )
        .orderBy(asc(albumItems.addedAt), asc(albums.id)),
    ]);
    const placed = await this.placed(row, prev, next, counted?.position);
    return placed && { ...placed, albums: inAlbums };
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
  ): Promise<DeletedItems | null> {
    const ids = [...new Set(itemIds)].filter(isUuid);
    return await this.db.transaction(async (tx) => {
      const rows = await this.lockItems(tx, albumId, ids);
      if (!areAllOf(rows, viewer)) return null;
      return await this.deleteLocked(tx, rows);
    });
  }

  /**
   * The same for items wherever they are, in albums or not. IDs that aren't items are skipped. Null,
   * with nothing deleted, if `viewer` didn't upload them all.
   */
  public async deleteFromLibrary(
    itemIds: string[],
    viewer: string,
  ): Promise<DeletedItems | null> {
    const ids = [...new Set(itemIds)].filter(isUuid);
    const { items, columns } = this.t;
    return await this.db.transaction(async (tx) => {
      const rows = await tx
        .select(columns.items)
        .from(items)
        .where(inArray(items.id, ids))
        .orderBy(asc(items.id))
        .for('update');
      if (!areAllOf(rows, viewer)) return null;
      return await this.deleteLocked(tx, rows);
    });
  }

  /**
   * Adds items to an album; any others they're in keep them. IDs that aren't items are skipped, and
   * so are files the album already has (those items themselves, or someone else's of the same file),
   * which are returned as `duplicates`. Check that the viewer can see the album first.
   *
   * Null, with nothing added, if `viewer` didn't upload them all: nobody else can show them to the
   * album's members.
   */
  public async add(
    albumId: string,
    itemIds: string[],
    viewer: string,
  ): Promise<{ added: number; duplicates: string[] } | null> {
    const ids = [...new Set(itemIds)].filter(isUuid);
    const { items, albumItems, columns } = this.t;
    return await this.db.transaction(async (tx) => {
      const rows = await tx
        .select(columns.items)
        .from(items)
        .where(inArray(items.id, ids))
        .orderBy(asc(items.id))
        // Only so they aren't deleted meanwhile.
        .for('key share');
      if (!areAllOf(rows, viewer)) return null;
      if (rows.length === 0) return { added: 0, duplicates: [] };
      await lockAlbums(this.t, tx, [albumId]);
      const { duplicates, others } = await this.splitByAlbum(tx, albumId, rows);
      if (others.length > 0) {
        await tx
          .insert(albumItems)
          .values(others.map((itemId) => ({ albumId, itemId })));
      }
      return { added: others.length, duplicates };
    });
  }

  /**
   * Takes these items, listed or not, out of an album. They stay in any others, and stay their
   * uploader's. Returns how many there were (IDs that aren't the album's items are skipped), and whose
   * they were. Check that the viewer can see the album first.
   *
   * Null, with nothing taken out, if `viewer` didn't upload them all and doesn't own the album.
   */
  public async remove(
    albumId: string,
    itemIds: string[],
    viewer: string,
  ): Promise<{ removed: number; uploaderIds: string[] } | null> {
    const ids = [...new Set(itemIds)].filter(isUuid);
    return await this.db.transaction(async (tx) => {
      const rows = await this.lockItems(tx, albumId, ids);
      if (rows.length === 0) return { removed: 0, uploaderIds: [] };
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
      return {
        removed: rows.length,
        uploaderIds: [...new Set(rows.flatMap((row) => row.uploadedBy ?? []))],
      };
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
    const { albumItems } = this.t;
    return await this.db.transaction(async (tx) => {
      const rows = await this.lockItems(tx, albumId, ids);
      if (rows.length === 0) return { moved: 0, duplicates: [] };
      if (!areAllOf(rows, viewer)) return null;
      await lockAlbums(this.t, tx, [albumId, toAlbumId]);

      const { duplicates, others: moving } = await this.splitByAlbum(
        tx,
        toAlbumId,
        rows,
      );
      if (moving.length === 0) return { moved: 0, duplicates };

      await takeOut(this.t, tx, albumId, moving);
      await tx
        .insert(albumItems)
        .values(moving.map((itemId) => ({ albumId: toAlbumId, itemId })));
      return { moved: moving.length, duplicates };
    });
  }

  /**
   * Deletes these items, locked: that way a job finishing now either has its derivatives found here,
   * or finds the item gone and deletes them itself.
   */
  private async deleteLocked(tx: Tx, rows: ItemRow[]): Promise<DeletedItems> {
    if (rows.length === 0) return { deleted: 0, albumIds: [], toDelete: [] };
    const { items, derivatives, itemBackups, pendingDeletes } = this.t;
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
  }

  /** Which of these items' files the album has already (`duplicates`). Lock the album first. */
  private async splitByAlbum(
    tx: Tx,
    albumId: string,
    rows: ItemRow[],
  ): Promise<{ duplicates: string[]; others: string[] }> {
    const { items, albumItems } = this.t;
    const there = await tx
      .select({
        checksum: items.checksumCrc64nvme,
        sizeBytes: items.originalSizeBytes,
      })
      .from(items)
      .innerJoin(albumItems, eq(albumItems.itemId, items.id))
      .where(
        and(
          eq(albumItems.albumId, albumId),
          inArray(
            items.checksumCrc64nvme,
            rows.map((row) => row.checksumCrc64nvme),
          ),
        ),
      );
    const files = new Set(there.map((f) => `${f.checksum}:${f.sizeBytes}`));
    const isThere = (row: ItemRow) =>
      files.has(`${row.checksumCrc64nvme}:${row.originalSizeBytes}`);
    return {
      duplicates: rows.filter(isThere).map((row) => row.id),
      others: rows.filter((row) => !isThere(row)).map((row) => row.id),
    };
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

  /** A listed item, if `viewer` uploaded it or it's in an album they can see. */
  public async visible(
    itemId: string,
    viewer: string,
  ): Promise<ItemRow | null> {
    if (!isUuid(itemId)) return null;
    const { items, albums, albumItems, columns } = this.t;
    const inVisibleAlbum = exists(
      this.db
        .select({ itemId: albumItems.itemId })
        .from(albumItems)
        .innerJoin(albums, eq(albums.id, albumItems.albumId))
        .where(
          and(eq(albumItems.itemId, items.id), this.access.visibleTo(viewer)),
        ),
    );
    const [item] = await this.db
      .select(columns.items)
      .from(items)
      .where(
        and(
          eq(items.id, itemId),
          this.listed(),
          or(eq(items.uploadedBy, viewer), inVisibleAlbum),
        ),
      );
    return item ?? null;
  }

  /** These of `uploader`'s items that are listed, by ID. */
  public async listedOf(
    uploader: string,
    itemIds: string[],
  ): Promise<Map<string, ItemRecord>> {
    if (itemIds.length === 0) return new Map();
    const { items, columns } = this.t;
    const rows = await this.db
      .select(columns.items)
      .from(items)
      .where(and(inArray(items.id, itemIds), this.inLibrary(uploader, false)));
    const records = await this.withDerivatives(rows);
    return new Map(records.map((item) => [item.id, item]));
  }

  /** The listed items `uploader` uploaded; with `unfiled`, only those kept nowhere else. */
  private inLibrary(uploader: string, unfiled: boolean) {
    const { items, albumItems } = this.t;
    const elsewhere = this.options.filedElsewhere?.();
    return and(
      eq(items.uploadedBy, uploader),
      this.listed(),
      unfiled
        ? notExists(
            this.db
              .select({ itemId: albumItems.itemId })
              .from(albumItems)
              .where(eq(albumItems.itemId, items.id)),
          )
        : undefined,
      unfiled && elsewhere ? not(elsewhere) : undefined,
    );
  }

  private async placed(
    row: ItemRow,
    prev: ItemRow | undefined,
    next: ItemRow | undefined,
    position = 0,
  ): Promise<PlacedItem | null> {
    const [item, ...neighbors] = await this.withDerivatives(
      [row, prev, next].filter((r): r is ItemRow => r !== undefined),
    );
    if (!item) return null;
    return {
      item,
      prev: prev ? (neighbors.shift() ?? null) : null,
      next: next ? (neighbors.shift() ?? null) : null,
      position,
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

/** Where an item goes by when it was taken, to compare with `(taken_at, id)`. */
function placeOf({ takenAt, id }: ItemRow) {
  // Raw SQL takes no Date.
  return sql`(${takenAt.toISOString()}::timestamptz, ${id}::uuid)`;
}

function areAllOf(rows: ItemRow[], uploader: string): boolean {
  return rows.every((row) => row.uploadedBy === uploader);
}
