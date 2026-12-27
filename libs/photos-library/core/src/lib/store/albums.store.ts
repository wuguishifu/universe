import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, inArray, or, sql, type SQL } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';

import { type AlbumAccess, InjectAlbumAccess } from '../access';
import { LibraryTables } from '../tables';

import { type DerivativeRow, isUuid } from './db';

/** An album with what's counted from its listed (ready) items. */
export type AlbumRecord = {
  id: string;
  slug: string;
  title: string;
  happenedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  itemCount: number;
  startAt: Date | null;
  endAt: Date | null;
  /** Its cover's thumbnail: the chosen cover while it's listed, else the first listed item's. */
  cover: Pick<
    DerivativeRow,
    'bucket' | 'key' | 'width' | 'height' | 'durationMs'
  > | null;
};

@Injectable()
export class AlbumsStore {
  constructor(
    @Inject(UNIVERSE_DB) private readonly db: UniverseDb,
    private readonly t: LibraryTables,
    @InjectAlbumAccess() private readonly access: AlbumAccess,
  ) {}

  /**
   * Every album `viewer` can see, newest first by when it happened, or by when it was made while
   * that's unset.
   */
  public list(viewer: string): Promise<AlbumRecord[]> {
    const { albums } = this.t;
    return this.select(this.access.visibleTo(viewer), [
      desc(sql`coalesce(${albums.happenedAt}, ${albums.createdAt})`),
      asc(albums.title),
    ]);
  }

  /** The album, if `viewer` can see it. */
  public async getBySlug(
    slug: string,
    viewer: string,
  ): Promise<AlbumRecord | null> {
    const { albums } = this.t;
    const [album] = await this.select(
      and(eq(albums.slug, slug), this.access.visibleTo(viewer)),
    );
    return album ?? null;
  }

  /** The album, if `viewer` can see it. */
  public async get(
    albumId: string,
    viewer: string,
  ): Promise<AlbumRecord | null> {
    if (!isUuid(albumId)) return null;
    const { albums } = this.t;
    const [album] = await this.select(
      and(eq(albums.id, albumId), this.access.visibleTo(viewer)),
    );
    return album ?? null;
  }

  /** The album's title, a capture time of last resort for its uploads, or null if it's gone. */
  public async titleOf(albumId: string): Promise<string | null> {
    const { albums } = this.t;
    const [album] = await this.db
      .select({ title: albums.title })
      .from(albums)
      .where(eq(albums.id, albumId));
    return album?.title ?? null;
  }

  /**
   * Makes `creatorId`'s album with a slug from `base`, made unique with `-2`, `-3`, …: the slug's
   * unique constraint decides, so two albums made at once can't take the same one. The app's
   * `AlbumAccess.created` runs in the same transaction.
   */
  public async create({
    base,
    title,
    happenedAt,
    creatorId,
  }: {
    base: string;
    title: string;
    happenedAt?: Date;
    creatorId: string;
  }): Promise<string> {
    const { albums } = this.t;
    return await this.db.transaction(async (tx) => {
      for (let n = 1; ; n++) {
        const slug = n === 1 ? base : `${base}-${n}`;
        const [created] = await tx
          .insert(albums)
          .values({ slug, title, happenedAt })
          .onConflictDoNothing({ target: albums.slug })
          .returning({ id: albums.id });
        if (!created) continue;
        await this.access.created?.(tx, created.id, creatorId);
        return created.id;
      }
    });
  }

  /** Whether there was such an album that `viewer` can see. */
  public async setHappenedAt(
    albumId: string,
    happenedAt: Date | null,
    viewer: string,
  ): Promise<boolean> {
    if (!isUuid(albumId)) return false;
    const { albums } = this.t;
    const updated = await this.db
      .update(albums)
      .set({ happenedAt })
      .where(and(eq(albums.id, albumId), this.access.visibleTo(viewer)))
      .returning({ id: albums.id });
    return updated.length > 0;
  }

  /**
   * Deletes the album, and none of its items: they stay in any others, and stay their uploader's. An
   * upload still going into it ends up in its uploader's library. Returns whose items it had, or why
   * nothing was deleted: there's no such album, or `viewer` doesn't own it.
   */
  public async delete(
    albumId: string,
    viewer: string,
  ): Promise<{ uploaderIds: string[] } | 'not_found' | 'not_owner'> {
    if (!isUuid(albumId)) return 'not_found';
    const owned = this.access.ownedBy?.(viewer);
    if (!owned) return 'not_owner';
    const { albums, albumItems, items, uploads } = this.t;
    return await this.db.transaction(async (tx) => {
      const find = (condition?: SQL) =>
        tx
          .select({ id: albums.id })
          .from(albums)
          .where(and(eq(albums.id, albumId), condition));
      if ((await find(owned)).length === 0) {
        return (await find()).length === 0 ? 'not_found' : 'not_owner';
      }
      // Deleting it clears `album_id` on its uploads and items, so they're locked before it is, in the
      // order everything else takes them. Promoting an upload locks it, then its item. Deleting an item
      // locks that, then the finished uploads it came from: so those aren't locked here.
      await tx
        .select({ id: uploads.id })
        .from(uploads)
        .where(
          and(
            eq(uploads.albumId, albumId),
            inArray(uploads.status, ['uploading', 'uploaded']),
          ),
        )
        .orderBy(asc(uploads.id))
        .for('update');
      const rows = await tx
        .select({ uploadedBy: items.uploadedBy })
        .from(items)
        .where(
          or(
            eq(items.albumId, albumId),
            inArray(
              items.id,
              tx
                .select({ itemId: albumItems.itemId })
                .from(albumItems)
                .where(eq(albumItems.albumId, albumId)),
            ),
          ),
        )
        .orderBy(asc(items.id))
        .for('update');
      await tx.delete(albums).where(eq(albums.id, albumId));
      return {
        uploaderIds: [...new Set(rows.flatMap((row) => row.uploadedBy ?? []))],
      };
    });
  }

  private async select(where?: SQL, order: SQL[] = []): Promise<AlbumRecord[]> {
    const { albums, items, albumItems, derivatives } = this.t;
    const listed = sql`${items.status} = 'ready'`;
    const stats = this.db
      .select({
        albumId: albumItems.albumId,
        itemCount: sql<number>`count(*)::int`.as('item_count'),
        startAt: sql<Date | null>`min(${items.takenAt})`
          .mapWith(items.takenAt)
          .as('start_at'),
        endAt: sql<Date | null>`max(${items.takenAt})`
          .mapWith(items.takenAt)
          .as('end_at'),
      })
      .from(items)
      .innerJoin(albumItems, eq(albumItems.itemId, items.id))
      .where(listed)
      .groupBy(albumItems.albumId)
      .as('stats');
    // The chosen cover while it's listed, else the first listed item, by the grid's order.
    const coverId = sql`coalesce(
      (select ${items.id} from ${items}
        where ${items.id} = ${albums.coverItemId} and ${listed}),
      (select ${items.id} from ${items}
        join ${albumItems} on ${albumItems.itemId} = ${items.id}
        where ${albumItems.albumId} = ${albums.id} and ${listed}
        order by ${items.takenAt}, ${items.id} limit 1)
    )`;
    const query = this.db
      .select({
        id: albums.id,
        slug: albums.slug,
        title: albums.title,
        happenedAt: albums.happenedAt,
        createdAt: albums.createdAt,
        updatedAt: albums.updatedAt,
        itemCount: sql<number>`coalesce(${stats.itemCount}, 0)`.mapWith(Number),
        startAt: stats.startAt,
        endAt: stats.endAt,
        coverBucket: derivatives.bucket,
        coverKey: derivatives.key,
        coverWidth: derivatives.width,
        coverHeight: derivatives.height,
        coverDurationMs: derivatives.durationMs,
      })
      .from(albums)
      .leftJoin(stats, eq(stats.albumId, albums.id))
      .leftJoin(
        derivatives,
        and(eq(derivatives.itemId, coverId), eq(derivatives.kind, 'thumb')),
      )
      .where(where)
      .orderBy(...order);
    return (await query).map(toRecord);
  }
}

function toRecord(row: {
  id: string;
  slug: string;
  title: string;
  happenedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  itemCount: number;
  startAt: Date | null;
  endAt: Date | null;
  coverBucket: string | null;
  coverKey: string | null;
  coverWidth: number | null;
  coverHeight: number | null;
  coverDurationMs: number | null;
}): AlbumRecord {
  const { coverBucket, coverKey, coverWidth, coverHeight, coverDurationMs } =
    row;
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    happenedAt: row.happenedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    itemCount: row.itemCount,
    startAt: row.startAt,
    endAt: row.endAt,
    cover:
      coverBucket && coverKey
        ? {
            bucket: coverBucket,
            key: coverKey,
            width: coverWidth,
            height: coverHeight,
            durationMs: coverDurationMs,
          }
        : null,
  };
}
