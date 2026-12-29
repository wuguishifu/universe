import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  notExists,
  sql,
  type SQL,
} from 'drizzle-orm';
import { unionAll } from 'drizzle-orm/pg-core';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import { type DerivativeRow, isUuid, type Tx } from '@libs/photos-library-core';
import { COLLECTION_COVERS } from '@projects/memories-contracts';
import {
  albumItems,
  albums,
  collectionItems,
  collections,
  derivatives,
  items,
} from '@projects/memories-db-schema';

import { memoriesAlbumAccess } from '../albums/album-access';

/** A collection with what's counted from its listed (ready) items. */
export type CollectionRecord = {
  id: string;
  title: string;
  createdAt: Date;
  album: { id: string; slug: string; title: string };
  itemCount: number;
  startAt: Date | null;
  endAt: Date | null;
  /** Its first few items' thumbnails. */
  covers: DerivativeRow[];
};

/** An item that's in no collection, or a collection: one of the two is set. */
export type EntryIds = { itemId: string | null; collectionId: string | null };

/** Where an item is in a list: the ones either side of it, and how many entries come before it. */
export type Place = {
  prevId: string | null;
  nextId: string | null;
  position: number;
};

type Paging = { page: number; pageSize: number };

const listed = eq(items.status, 'ready');

/**
 * Collections and what's in them, for a signed-in user (`viewer`): one in an album they can't see
 * doesn't exist. Anything that changes them locks the album first, as the library's stores do for
 * what's in it, so changes take turns and an item isn't grouped while it leaves the album.
 */
@Injectable()
export class CollectionsStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  /** A page of every collection `viewer` can see, or one album's, newest first, and how many. */
  public async page(
    viewer: string,
    { page, pageSize, albumId }: Paging & { albumId?: string },
  ): Promise<{ collections: CollectionRecord[]; total: number }> {
    if (albumId !== undefined && !isUuid(albumId)) {
      return { collections: [], total: 0 };
    }
    const visible = and(
      memoriesAlbumAccess.visibleTo(viewer),
      albumId === undefined ? undefined : eq(collections.albumId, albumId),
    );
    const [found, [counted]] = await Promise.all([
      this.select(visible, {
        paging: { page, pageSize },
        counting:
          albumId === undefined
            ? inArray(
                collectionItems.albumId,
                this.db
                  .select({ id: albums.id })
                  .from(albums)
                  .where(memoriesAlbumAccess.visibleTo(viewer)),
              )
            : eq(collectionItems.albumId, albumId),
      }),
      this.db
        .select({ total: count() })
        .from(collections)
        .innerJoin(albums, eq(albums.id, collections.albumId))
        .where(visible),
    ]);
    return { collections: found, total: counted?.total ?? 0 };
  }

  public async get(
    collectionId: string,
    viewer: string,
  ): Promise<CollectionRecord | null> {
    if (!isUuid(collectionId)) return null;
    const [collection] = await this.select(
      and(
        eq(collections.id, collectionId),
        memoriesAlbumAccess.visibleTo(viewer),
      ),
      { counting: eq(collectionItems.collectionId, collectionId) },
    );
    return collection ?? null;
  }

  /** These collections, by ID. Check that the viewer can see their albums first. */
  public async byIds(
    collectionIds: string[],
  ): Promise<Map<string, CollectionRecord>> {
    if (collectionIds.length === 0) return new Map();
    const found = await this.select(inArray(collections.id, collectionIds), {
      counting: inArray(collectionItems.collectionId, collectionIds),
    });
    return new Map(found.map((collection) => [collection.id, collection]));
  }

  /**
   * A page of what's in an album with each collection as one entry, oldest first, and how many
   * entries there are. Check that the viewer can see the album first.
   */
  public async entriesPage(
    albumId: string,
    paging: Paging,
  ): Promise<{ entries: EntryIds[]; total: number }> {
    return await this.pageOf(this.entriesOf(albumId), paging);
  }

  /**
   * Where a listed item of an album goes among its entries, with the items either side of it that are
   * in no collection. One that's in a collection is placed where it would be without. Null if the album
   * doesn't have it. Check that the viewer can see the album first.
   */
  public async placeInEntries(
    albumId: string,
    itemId: string,
  ): Promise<Place | null> {
    if (!isUuid(itemId)) return null;
    const [found] = await this.db
      .select({ id: items.id })
      .from(albumItems)
      .innerJoin(items, eq(items.id, albumItems.itemId))
      .where(
        and(
          eq(albumItems.albumId, albumId),
          eq(albumItems.itemId, itemId),
          listed,
        ),
      );
    return found ? await this.placeIn(this.entriesOf(albumId), itemId) : null;
  }

  /**
   * A page of a collection's listed items, by when they were taken, and how many it has. Check that
   * the viewer can see it first.
   */
  public async itemsPage(
    collectionId: string,
    paging: Paging,
  ): Promise<{ itemIds: string[]; total: number }> {
    const { entries, total } = await this.pageOf(
      this.itemsOf(collectionId).as('entries'),
      paging,
    );
    return { itemIds: entries.flatMap((entry) => entry.itemId ?? []), total };
  }

  /** Where a listed item is in a collection, or null. Check that the viewer can see it first. */
  public async placeInCollection(
    collectionId: string,
    itemId: string,
  ): Promise<Place | null> {
    if (!isUuid(itemId)) return null;
    const list = this.itemsOf(collectionId).as('entries');
    const [found] = await this.db
      .select({ itemId: list.itemId })
      .from(list)
      .where(eq(list.itemId, itemId));
    return found ? await this.placeIn(list, itemId) : null;
  }

  /**
   * Makes a collection with these items of the album in it (see `addItems`). Its ID, or null if
   * there's no such album that `viewer` can see.
   */
  public async create(
    { albumId, title }: { albumId: string; title: string },
    itemIds: string[],
    viewer: string,
  ): Promise<string | null> {
    if (!isUuid(albumId)) return null;
    return await this.db.transaction(async (tx) => {
      if (!(await this.lockAlbum(tx, albumId, viewer))) return null;
      const [created] = await tx
        .insert(collections)
        .values({ albumId, title })
        .returning({ id: collections.id });
      if (!created) throw new Error("The collection wasn't saved");
      await this.put(tx, { id: created.id, albumId }, itemIds);
      return created.id;
    });
  }

  /** The album it's in, or null if there's no such collection that `viewer` can see. */
  public async rename(
    collectionId: string,
    title: string,
    viewer: string,
  ): Promise<{ albumId: string } | null> {
    return await this.change(collectionId, viewer, async (tx, { albumId }) => {
      await tx
        .update(collections)
        .set({ title })
        .where(eq(collections.id, collectionId));
      return { albumId };
    });
  }

  /** Deletes a collection, leaving its items in the album. Returns as `rename` does. */
  public async delete(
    collectionId: string,
    viewer: string,
  ): Promise<{ albumId: string } | null> {
    return await this.change(collectionId, viewer, async (tx, { albumId }) => {
      await tx.delete(collections).where(eq(collections.id, collectionId));
      return { albumId };
    });
  }

  /**
   * Puts items of the album in a collection, out of any other of the album's. IDs that aren't the
   * album's items are skipped. Returns how many weren't in it before, or null as `rename` does.
   */
  public async addItems(
    collectionId: string,
    itemIds: string[],
    viewer: string,
  ): Promise<{ albumId: string; added: number } | null> {
    return await this.change(collectionId, viewer, async (tx, collection) => ({
      albumId: collection.albumId,
      added: await this.put(tx, collection, itemIds),
    }));
  }

  /** Takes items out of a collection. How many were in it, or null as `rename` does. */
  public async removeItems(
    collectionId: string,
    itemIds: string[],
    viewer: string,
  ): Promise<{ albumId: string; removed: number } | null> {
    const ids = itemIds.filter(isUuid);
    return await this.change(collectionId, viewer, async (tx, { albumId }) => {
      const removed = await tx
        .delete(collectionItems)
        .where(
          and(
            eq(collectionItems.collectionId, collectionId),
            inArray(collectionItems.itemId, ids),
          ),
        )
        .returning({ itemId: collectionItems.itemId });
      return { albumId, removed: removed.length };
    });
  }

  /** Runs `work` with a collection's album locked. Null, without running it, if there's none. */
  private async change<T>(
    collectionId: string,
    viewer: string,
    work: (tx: Tx, collection: { id: string; albumId: string }) => Promise<T>,
  ): Promise<T | null> {
    if (!isUuid(collectionId)) return null;
    return await this.db.transaction(async (tx) => {
      const find = () =>
        tx
          .select({ id: collections.id, albumId: collections.albumId })
          .from(collections)
          .where(eq(collections.id, collectionId));
      const [found] = await find();
      if (!found || !(await this.lockAlbum(tx, found.albumId, viewer))) {
        return null;
      }
      // Asked again: it could have been deleted while this waited for the lock.
      const [collection] = await find();
      return collection ? await work(tx, collection) : null;
    });
  }

  /** Locks an album, if `viewer` can see it. Whether they can. */
  private async lockAlbum(
    tx: Tx,
    albumId: string,
    viewer: string,
  ): Promise<boolean> {
    const [locked] = await tx
      .select({ id: albums.id })
      .from(albums)
      .where(and(eq(albums.id, albumId), memoriesAlbumAccess.visibleTo(viewer)))
      .for('no key update');
    return locked !== undefined;
  }

  /** `addItems`, with the album locked. */
  private async put(
    tx: Tx,
    { id: collectionId, albumId }: { id: string; albumId: string },
    itemIds: string[],
  ): Promise<number> {
    const ids = itemIds.filter(isUuid);
    if (ids.length === 0) return 0;
    const inAlbum = await tx
      .select({ itemId: albumItems.itemId })
      .from(albumItems)
      .where(
        and(eq(albumItems.albumId, albumId), inArray(albumItems.itemId, ids)),
      );
    if (inAlbum.length === 0) return 0;
    const rows = await tx
      .insert(collectionItems)
      .values(inAlbum.map(({ itemId }) => ({ albumId, itemId, collectionId })))
      .onConflictDoUpdate({
        target: [collectionItems.albumId, collectionItems.itemId],
        set: { collectionId },
        setWhere: sql`${collectionItems.collectionId} <> ${collectionId}`,
      })
      .returning({ itemId: collectionItems.itemId });
    return rows.length;
  }

  /** What's in an album, with each collection as one entry. */
  private entriesOf(albumId: string) {
    const loose = this.db
      .select(itemEntry)
      .from(albumItems)
      .innerJoin(items, eq(items.id, albumItems.itemId))
      .where(
        and(
          eq(albumItems.albumId, albumId),
          listed,
          notExists(
            this.db
              .select({ itemId: collectionItems.itemId })
              .from(collectionItems)
              .where(
                and(
                  eq(collectionItems.albumId, albumItems.albumId),
                  eq(collectionItems.itemId, albumItems.itemId),
                ),
              ),
          ),
        ),
      );
    const stats = this.stats(eq(collectionItems.albumId, albumId));
    const grouped = this.db
      .select({
        itemId: sql<string | null>`null::uuid`.as('item_id'),
        collectionId: sql<string | null>`${collections.id}`.as('collection_id'),
        at: placedAt(stats).as('at'),
        // Its first item's, so it's exactly where that would be.
        tie: sql<string>`coalesce(${stats.firstItemId}, ${collections.id})`.as(
          'tie',
        ),
      })
      .from(collections)
      .leftJoin(stats, eq(stats.collectionId, collections.id))
      .where(eq(collections.albumId, albumId));
    return unionAll(loose, grouped).as('entries');
  }

  /** A collection's listed items, as entries. */
  private itemsOf(collectionId: string) {
    return this.db
      .select(itemEntry)
      .from(collectionItems)
      .innerJoin(items, eq(items.id, collectionItems.itemId))
      .where(and(eq(collectionItems.collectionId, collectionId), listed));
  }

  private async pageOf(
    list: ReturnType<CollectionsStore['entriesOf']>,
    { page, pageSize }: Paging,
  ): Promise<{ entries: EntryIds[]; total: number }> {
    const [entries, [counted]] = await Promise.all([
      this.db
        .select({ itemId: list.itemId, collectionId: list.collectionId })
        .from(list)
        .orderBy(asc(list.at), asc(list.tie))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      this.db.select({ total: count() }).from(list),
    ]);
    return { entries, total: counted?.total ?? 0 };
  }

  private async placeIn(
    list: ReturnType<CollectionsStore['entriesOf']>,
    itemId: string,
  ): Promise<Place> {
    const here = sql`(select ${items.takenAt}, ${items.id} from ${items} where ${items.id} = ${itemId})`;
    const before = sql`(${list.at}, ${list.tie}) < ${here}`;
    const after = sql`(${list.at}, ${list.tie}) > ${here}`;
    const neighbor = (side: SQL, order: typeof asc) =>
      this.db
        .select({ itemId: list.itemId })
        .from(list)
        .where(and(isNotNull(list.itemId), side))
        .orderBy(order(list.at), order(list.tie))
        .limit(1);
    const [[prev], [next], [counted]] = await Promise.all([
      neighbor(before, desc),
      neighbor(after, asc),
      this.db.select({ position: count() }).from(list).where(before),
    ]);
    return {
      prevId: prev?.itemId ?? null,
      nextId: next?.itemId ?? null,
      position: counted?.position ?? 0,
    };
  }

  /** What's counted from each collection's listed items; one without any isn't there. */
  private stats(where: SQL) {
    return this.db
      .select({
        collectionId: collectionItems.collectionId,
        itemCount: sql<number>`count(*)::int`.as('item_count'),
        startAt: sql<Date | null>`min(${items.takenAt})`
          .mapWith(items.takenAt)
          .as('start_at'),
        endAt: sql<Date | null>`max(${items.takenAt})`
          .mapWith(items.takenAt)
          .as('end_at'),
        firstItemId:
          sql<string>`(array_agg(${items.id} order by ${items.takenAt}, ${items.id}))[1]`.as(
            'first_item_id',
          ),
      })
      .from(collectionItems)
      .innerJoin(items, eq(items.id, collectionItems.itemId))
      .where(and(listed, where))
      .groupBy(collectionItems.collectionId)
      .as('stats');
  }

  /**
   * Collections newest first, all of them unless there's `paging`. `counting` is a condition on
   * `collection_items` that holds for all of theirs, so the rest aren't counted.
   */
  private async select(
    where: SQL | undefined,
    { paging, counting }: { paging?: Paging; counting: SQL },
  ): Promise<CollectionRecord[]> {
    const stats = this.stats(counting);
    const query = this.db
      .select({
        id: collections.id,
        title: collections.title,
        createdAt: collections.createdAt,
        album: { id: albums.id, slug: albums.slug, title: albums.title },
        itemCount: sql<number>`coalesce(${stats.itemCount}, 0)`.mapWith(Number),
        startAt: stats.startAt,
        endAt: stats.endAt,
      })
      .from(collections)
      .innerJoin(albums, eq(albums.id, collections.albumId))
      .leftJoin(stats, eq(stats.collectionId, collections.id))
      .where(where)
      .orderBy(desc(placedAt(stats)), desc(collections.id));
    const rows = await (paging
      ? query.limit(paging.pageSize).offset((paging.page - 1) * paging.pageSize)
      : query);
    const covers = await this.covers(rows.map((row) => row.id));
    return rows.map((row) => ({ ...row, covers: covers.get(row.id) ?? [] }));
  }

  /** Each collection's first few thumbnails. */
  private async covers(
    collectionIds: string[],
  ): Promise<Map<string, DerivativeRow[]>> {
    const covers = new Map<string, DerivativeRow[]>();
    if (collectionIds.length === 0) return covers;
    const ranked = this.db
      .select({
        collectionId: collectionItems.collectionId,
        itemId: collectionItems.itemId,
        place: sql<number>`row_number() over (
          partition by ${collectionItems.collectionId}
          order by ${items.takenAt}, ${items.id}
        )`.as('place'),
      })
      .from(collectionItems)
      .innerJoin(items, eq(items.id, collectionItems.itemId))
      .where(and(inArray(collectionItems.collectionId, collectionIds), listed))
      .as('ranked');
    const rows = await this.db
      .select({ collectionId: ranked.collectionId, thumb: derivatives })
      .from(ranked)
      .innerJoin(
        derivatives,
        and(
          eq(derivatives.itemId, ranked.itemId),
          eq(derivatives.kind, 'thumb'),
        ),
      )
      .where(sql`${ranked.place} <= ${COLLECTION_COVERS}`)
      .orderBy(asc(ranked.place));
    for (const { collectionId, thumb } of rows) {
      covers.set(collectionId, [...(covers.get(collectionId) ?? []), thumb]);
    }
    return covers;
  }
}

/** An item as an entry, in the order of `(at, tie)`, which is the library's for an album. */
const itemEntry = {
  itemId: sql<string | null>`${items.id}`.as('item_id'),
  collectionId: sql<string | null>`null::uuid`.as('collection_id'),
  at: sql<Date>`${items.takenAt}`.as('at'),
  tie: sql<string>`${items.id}`.as('tie'),
};

/** What a collection is sorted by: its earliest item, or when it was made while it has none. */
function placedAt(stats: ReturnType<CollectionsStore['stats']>) {
  return sql<Date>`coalesce(${stats.startAt}, ${collections.createdAt})`;
}
