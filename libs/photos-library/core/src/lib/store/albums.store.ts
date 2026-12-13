import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, sql, type SQL } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';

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
  ) {}

  /** Every album, newest first by when it happened, or by when it was made while that's unset. */
  public list(): Promise<AlbumRecord[]> {
    const { albums } = this.t;
    return this.select(undefined, [
      desc(sql`coalesce(${albums.happenedAt}, ${albums.createdAt})`),
      asc(albums.title),
    ]);
  }

  public async getBySlug(slug: string): Promise<AlbumRecord | null> {
    const { albums } = this.t;
    const [album] = await this.select(eq(albums.slug, slug));
    return album ?? null;
  }

  public async get(albumId: string): Promise<AlbumRecord | null> {
    if (!isUuid(albumId)) return null;
    const { albums } = this.t;
    const [album] = await this.select(eq(albums.id, albumId));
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
    const { albums } = this.t;
    for (let n = 1; ; n++) {
      const slug = n === 1 ? base : `${base}-${n}`;
      const [created] = await this.db
        .insert(albums)
        .values({ slug, title, happenedAt })
        .onConflictDoNothing({ target: albums.slug })
        .returning({ id: albums.id });
      if (created) return created.id;
    }
  }

  /** Whether there was such an album. */
  public async setHappenedAt(
    albumId: string,
    happenedAt: Date | null,
  ): Promise<boolean> {
    if (!isUuid(albumId)) return false;
    const { albums } = this.t;
    const updated = await this.db
      .update(albums)
      .set({ happenedAt })
      .where(eq(albums.id, albumId))
      .returning({ id: albums.id });
    return updated.length > 0;
  }

  private async select(where?: SQL, order: SQL[] = []): Promise<AlbumRecord[]> {
    const { albums, items, derivatives } = this.t;
    const listed = sql`${items.status} = 'ready'`;
    const stats = this.db
      .select({
        albumId: items.albumId,
        itemCount: sql<number>`count(*)::int`.as('item_count'),
        startAt: sql<Date | null>`min(${items.takenAt})`
          .mapWith(items.takenAt)
          .as('start_at'),
        endAt: sql<Date | null>`max(${items.takenAt})`
          .mapWith(items.takenAt)
          .as('end_at'),
      })
      .from(items)
      .where(listed)
      .groupBy(items.albumId)
      .as('stats');
    // The chosen cover while it's listed, else the first listed item, by the grid's order.
    const coverId = sql`coalesce(
      (select ${items.id} from ${items}
        where ${items.id} = ${albums.coverItemId} and ${listed}),
      (select ${items.id} from ${items}
        where ${items.albumId} = ${albums.id} and ${listed}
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
