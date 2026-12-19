import { Inject, Injectable } from '@nestjs/common';
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  notExists,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';

import { randomUUID } from 'node:crypto';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import {
  DERIVATIVE_KINDS,
  type DerivativeKind,
  type ReprocessSelector,
} from '@libs/photos-library-contracts';

import {
  derivativesFor,
  type JobInput,
  type MediaInfo,
  type S3Location,
} from '../common/album-types';
import { LibraryTables } from '../tables';

import { albumsOf } from './album-items';
import { STUCK_AFTER_MS } from './backups.store';
import { type Db, isUuid, type ItemRow } from './db';

/** A derivative a job made. */
export type MadeDerivative = {
  bucket: string;
  key: string;
  contentType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  durationMs?: number;
};

export type Completion = {
  /** Whether these were the item's results to save: its job's token was still `token`. */
  applied: boolean;
  /**
   * The item's derivatives now. A stale job deletes its own outputs except these (a retry of a
   * saved job finds its outputs here).
   */
  inUse: S3Location[];
  /** Derivatives saving replaced, now in `pending_deletes`: delete them, then `deleted` them. */
  replaced: S3Location[];
  /** The item, or null if it's been deleted. */
  item: ItemRow | null;
  /** The albums it's in, if the results were saved. */
  albumIds: string[];
  /** Whether saving listed it. */
  listed: boolean;
};

/** Items given new jobs per call. */
const REPROCESS_PAGE = 100;

@Injectable()
export class ProcessingStore {
  constructor(
    @Inject(UNIVERSE_DB) private readonly db: UniverseDb,
    private readonly t: LibraryTables,
  ) {}

  /**
   * Saves a job's derivatives, if its token is still the item's: a reprocess queued since, or this
   * job having been saved already (a retry), makes it stale. The item is listed once it has a
   * thumbnail. Derivatives it replaces go into `pending_deletes` in the same transaction, so a
   * delete that fails is retried.
   */
  public completeItem(
    itemId: string,
    token: string,
    made: Partial<Record<DerivativeKind, MadeDerivative>>,
  ): Promise<Completion> {
    const { items, derivatives, itemJobs, pendingDeletes, columns } = this.t;
    return this.db.transaction(async (tx) => {
      const [item] = await tx
        .select(columns.items)
        .from(items)
        .where(eq(items.id, itemId))
        .for('update');
      if (!item) {
        return {
          applied: false,
          inUse: [],
          replaced: [],
          item: null,
          albumIds: [],
          listed: false,
        };
      }
      const before = await tx
        .select(columns.derivatives)
        .from(derivatives)
        .where(eq(derivatives.itemId, itemId));
      const [job] = await tx
        .delete(itemJobs)
        .where(and(eq(itemJobs.itemId, itemId), eq(itemJobs.token, token)))
        .returning({ itemId: itemJobs.itemId });
      if (!job) {
        return {
          applied: false,
          inUse: before.map(locationOf),
          replaced: [],
          item,
          albumIds: [],
          listed: false,
        };
      }

      const replaced: S3Location[] = [];
      const after = new Map(before.map((row) => [row.kind, locationOf(row)]));
      for (const kind of DERIVATIVE_KINDS) {
        const derivative = made[kind];
        if (!derivative) continue;
        const old = after.get(kind);
        if (old && old.key !== derivative.key) replaced.push(old);
        const values = {
          bucket: derivative.bucket,
          key: derivative.key,
          contentType: derivative.contentType,
          sizeBytes: derivative.sizeBytes,
          width: derivative.width ?? null,
          height: derivative.height ?? null,
          durationMs: derivative.durationMs ?? null,
        };
        await tx
          .insert(derivatives)
          .values({ itemId, kind, ...values })
          .onConflictDoUpdate({
            target: [derivatives.itemId, derivatives.kind],
            set: values,
          });
        after.set(kind, { bucket: derivative.bucket, key: derivative.key });
      }
      if (replaced.length > 0) {
        await tx.insert(pendingDeletes).values(replaced).onConflictDoNothing();
      }

      const listed = after.has('thumb') && item.status !== 'ready';
      const display = made.display;
      await tx
        .update(items)
        .set({
          ...(after.has('thumb') ? { status: 'ready' as const } : {}),
          ...(display
            ? { width: display.width ?? null, height: display.height ?? null }
            : {}),
        })
        .where(eq(items.id, itemId));
      return {
        applied: true,
        inUse: [...after.values()],
        replaced,
        item,
        albumIds: await albumsOf(this.t, tx, [itemId]),
        listed,
      };
    });
  }

  /**
   * Records a job's failure, if its token is still the item's. A listed item stays listed with
   * what it had; one never listed is `failed`.
   */
  public failItem(
    itemId: string,
    token: string,
    error: string,
  ): Promise<{ applied: boolean; uploadedBy: string | null }> {
    const { items, itemJobs, itemStatus } = this.t;
    return this.db.transaction(async (tx) => {
      // The item first, then its job, as completeItem takes them, so the two can't deadlock.
      const [locked] = await tx
        .select({ id: items.id })
        .from(items)
        .where(eq(items.id, itemId))
        .for('update');
      if (!locked) return { applied: false, uploadedBy: null };
      const [job] = await tx
        .update(itemJobs)
        .set({ state: 'failed', error: error.slice(0, 4000) })
        .where(and(eq(itemJobs.itemId, itemId), eq(itemJobs.token, token)))
        .returning({ itemId: itemJobs.itemId });
      if (!job) return { applied: false, uploadedBy: null };
      const [item] = await tx
        .update(items)
        .set({
          status: sql`case when ${items.status} = 'ready' then 'ready'::${itemStatus} else 'failed'::${itemStatus} end`,
        })
        .where(eq(items.id, itemId))
        .returning({ uploadedBy: items.uploadedBy });
      return { applied: true, uploadedBy: item?.uploadedBy ?? null };
    });
  }

  /** Takes deleted objects out of `pending_deletes`. */
  public async deleted(objects: S3Location[]): Promise<void> {
    if (objects.length === 0) return;
    const { pendingDeletes } = this.t;
    await this.db
      .delete(pendingDeletes)
      .where(
        or(
          ...objects.map(({ bucket, key }) =>
            and(eq(pendingDeletes.bucket, bucket), eq(pendingDeletes.key, key)),
          ),
        ),
      );
  }

  /**
   * Objects waiting to be deleted since before `before`, oldest first, without those kept for a
   * backup that's still queued (and not stuck).
   */
  public async pendingDeletes(
    before: Date,
    limit: number,
  ): Promise<S3Location[]> {
    const { pendingDeletes, itemBackups } = this.t;
    const backupQueued = this.db
      .select({ itemId: itemBackups.itemId })
      .from(itemBackups)
      .where(
        and(
          eq(itemBackups.itemId, pendingDeletes.backupItemId),
          eq(itemBackups.status, 'queued'),
          gt(itemBackups.queuedAt, new Date(Date.now() - STUCK_AFTER_MS)),
        ),
      );
    return await this.db
      .select({
        bucket: pendingDeletes.bucket,
        key: pendingDeletes.key,
      })
      .from(pendingDeletes)
      .where(
        and(
          lt(pendingDeletes.createdAt, before),
          or(isNull(pendingDeletes.backupItemId), notExists(backupQueued)),
        ),
      )
      .orderBy(asc(pendingDeletes.createdAt))
      .limit(limit);
  }

  /** What's kept in `pending_deletes` for a deleted item's backup. */
  public async heldForBackup(itemId: string): Promise<S3Location[]> {
    const { pendingDeletes } = this.t;
    return await this.db
      .select({ bucket: pendingDeletes.bucket, key: pendingDeletes.key })
      .from(pendingDeletes)
      .where(eq(pendingDeletes.backupItemId, itemId));
  }

  /**
   * Gives a page of the selected items new jobs (the requested derivatives that apply to each,
   * default all) and returns them to queue, with the cursor for the next page: pass it back until
   * it's null. By `itemIds`, it's one page.
   */
  public requeue(
    selector: ReprocessSelector,
    requested: DerivativeKind[] | undefined,
    after: string | null,
  ): Promise<{ toQueue: JobInput[]; next: string | null }> {
    const { items, albums, albumItems, columns } = this.t;
    const where: (SQL | undefined)[] = [
      after ? gt(items.id, after) : undefined,
    ];
    if ('itemIds' in selector) {
      const ids = selector.itemIds.filter(isUuid);
      if (ids.length === 0) return Promise.resolve({ toQueue: [], next: null });
      where.push(inArray(items.id, ids));
    } else {
      if (selector.kind) where.push(eq(items.kind, selector.kind));
      if (selector.album) {
        where.push(
          inArray(
            items.id,
            this.db
              .select({ itemId: albumItems.itemId })
              .from(albumItems)
              .innerJoin(albums, eq(albums.id, albumItems.albumId))
              .where(eq(albums.slug, selector.album)),
          ),
        );
      }
    }
    const limit =
      'itemIds' in selector ? selector.itemIds.length : REPROCESS_PAGE;
    return this.db.transaction(async (tx) => {
      const page = await tx
        .select(columns.items)
        .from(items)
        .where(and(...where))
        .orderBy(asc(items.id))
        .limit(limit)
        // So none is deleted before it has its job, which would fail the whole page.
        .for('update');
      const toQueue: JobInput[] = [];
      for (const item of page) {
        const applicable = derivativesFor(item.kind, item.motionKey !== null);
        const derivatives = requested
          ? applicable.filter((kind) => requested.includes(kind))
          : applicable;
        if (derivatives.length === 0) continue;
        toQueue.push(await newJob(this.t, tx, item, derivatives));
      }
      const last = page.at(-1);
      return {
        toQueue,
        next:
          'itemIds' in selector || !last || page.length < limit
            ? null
            : last.id,
      };
    });
  }
}

/**
 * Gives an item a new job, replacing any it had, and returns it to queue. Its token is also the
 * job's idempotency key in BullMQ.
 */
export async function newJob(
  { itemJobs }: LibraryTables,
  tx: Db,
  item: ItemRow,
  derivatives: DerivativeKind[],
): Promise<JobInput> {
  const token = randomUUID();
  const values = {
    token,
    derivatives,
    state: 'queued' as const,
    error: null,
    queuedAt: new Date(),
  };
  await tx
    .insert(itemJobs)
    .values({ itemId: item.id, ...values })
    .onConflictDoUpdate({ target: itemJobs.itemId, set: values });
  return toJobInput(item, token, derivatives);
}

export function toJobInput(
  item: ItemRow,
  token: string,
  derivatives: DerivativeKind[],
): JobInput {
  return {
    itemId: item.id,
    token,
    kind: item.kind,
    original: { bucket: item.originalBucket, key: item.originalKey },
    ...(item.motionBucket && item.motionKey
      ? { motion: { bucket: item.motionBucket, key: item.motionKey } }
      : {}),
    media: mediaOf(item),
    derivatives,
  };
}

function mediaOf(item: ItemRow): MediaInfo {
  const media: MediaInfo = {};
  if (item.mediaWidth !== null) media.width = item.mediaWidth;
  if (item.mediaHeight !== null) media.height = item.mediaHeight;
  if (item.durationMs !== null) media.durationMs = item.durationMs;
  if (item.orientation !== null) media.orientation = item.orientation;
  if (item.rotationDeg !== null) media.rotationDeg = item.rotationDeg;
  if (item.hdr !== null) media.hdr = item.hdr;
  if (item.motionHdr !== null) media.motionHdr = item.motionHdr;
  return media;
}

function locationOf(row: { bucket: string; key: string }): S3Location {
  return { bucket: row.bucket, key: row.key };
}
