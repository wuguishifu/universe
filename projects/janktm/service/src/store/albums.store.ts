import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import {
  albumAlbums,
  albumDerivatives,
  albumItems,
} from '@projects/janktm-db-schema';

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

const listed = sql`${albumItems.status} = 'ready'`;

@Injectable()
export class AlbumsStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  /** Every album, newest first by when it happened, or by when it was made while that's unset. */
  public list(): Promise<AlbumRecord[]> {
    return this.select(undefined, [
      desc(sql`coalesce(${albumAlbums.happenedAt}, ${albumAlbums.createdAt})`),
      asc(albumAlbums.title),
    ]);
  }

  public async getBySlug(slug: string): Promise<AlbumRecord | null> {
    const [album] = await this.select(eq(albumAlbums.slug, slug));
    return album ?? null;
  }

  public async get(albumId: string): Promise<AlbumRecord | null> {
    if (!isUuid(albumId)) return null;
    const [album] = await this.select(eq(albumAlbums.id, albumId));
    return album ?? null;
  }

  /** The album's title, a capture time of last resort for its uploads, or null if it's gone. */
  public async titleOf(albumId: string): Promise<string | null> {
    const [album] = await this.db
      .select({ title: albumAlbums.title })
      .from(albumAlbums)
      .where(eq(albumAlbums.id, albumId));
    return album?.title ?? null;
  }

  /**
   * Makes an album with a slug from `base`, made unique with `-2`, `-3`, …: the slug's unique
   * constraint decides, so two albums made at once can't take the same one.
   */
  public async create({
    base,
    title,
    happenedAt,
  }: {
    base: string;
    title: string;
    happenedAt?: Date;
  }): Promise<string> {
    for (let n = 1; ; n++) {
      const slug = n === 1 ? base : `${base}-${n}`;
      const [created] = await this.db
        .insert(albumAlbums)
        .values({ slug, title, happenedAt })
        .onConflictDoNothing({ target: albumAlbums.slug })
        .returning({ id: albumAlbums.id });
      if (created) return created.id;
    }
  }

  /** Whether there was such an album. */
  public async setHappenedAt(
    albumId: string,
    happenedAt: Date | null,
  ): Promise<boolean> {
    if (!isUuid(albumId)) return false;
    const updated = await this.db
      .update(albumAlbums)
      .set({ happenedAt })
      .where(eq(albumAlbums.id, albumId))
      .returning({ id: albumAlbums.id });
    return updated.length > 0;
  }

  private async select(where?: SQL, order: SQL[] = []): Promise<AlbumRecord[]> {
    const stats = this.db
      .select({
        albumId: albumItems.albumId,
        itemCount: sql<number>`count(*)::int`.as('item_count'),
        startAt: sql<Date | null>`min(${albumItems.takenAt})`
          .mapWith(albumItems.takenAt)
          .as('start_at'),
        endAt: sql<Date | null>`max(${albumItems.takenAt})`
          .mapWith(albumItems.takenAt)
          .as('end_at'),
      })
      .from(albumItems)
      .where(listed)
      .groupBy(albumItems.albumId)
      .as('stats');
    // The chosen cover while it's listed, else the first listed item, by the grid's order.
    const coverId = sql`coalesce(
      (select ${albumItems.id} from ${albumItems}
        where ${albumItems.id} = ${albumAlbums.coverItemId} and ${listed}),
      (select ${albumItems.id} from ${albumItems}
        where ${albumItems.albumId} = ${albumAlbums.id} and ${listed}
        order by ${albumItems.takenAt}, ${albumItems.id} limit 1)
    )`;
    const query = this.db
      .select({
        id: albumAlbums.id,
        slug: albumAlbums.slug,
        title: albumAlbums.title,
        happenedAt: albumAlbums.happenedAt,
        createdAt: albumAlbums.createdAt,
        updatedAt: albumAlbums.updatedAt,
        itemCount: sql<number>`coalesce(${stats.itemCount}, 0)`.mapWith(Number),
        startAt: stats.startAt,
        endAt: stats.endAt,
        coverBucket: albumDerivatives.bucket,
        coverKey: albumDerivatives.key,
        coverWidth: albumDerivatives.width,
        coverHeight: albumDerivatives.height,
        coverDurationMs: albumDerivatives.durationMs,
      })
      .from(albumAlbums)
      .leftJoin(stats, eq(stats.albumId, albumAlbums.id))
      .leftJoin(
        albumDerivatives,
        and(
          eq(albumDerivatives.itemId, coverId),
          eq(albumDerivatives.kind, 'thumb'),
        ),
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
