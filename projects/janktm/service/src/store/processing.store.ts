import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, lt, or, type SQL, sql } from 'drizzle-orm';

import { randomUUID } from 'node:crypto';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import type {
  DerivativeKind,
  ReprocessSelector,
} from '@projects/janktm-contracts';
import {
  ALBUM_DERIVATIVE_KINDS,
  albumAlbums,
  albumDerivatives,
  albumItemJobs,
  albumItems,
  albumPendingDeletes,
} from '@projects/janktm-db-schema';

import {
  derivativesFor,
  type JobInput,
  type MediaInfo,
  type S3Location,
} from '../modules/common/album-types';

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
  albumId: string | null;
  /** Whether saving listed it. */
  listed: boolean;
  uploadedBy: string | null;
};

/** Items given new jobs per call. */
const REPROCESS_PAGE = 100;

@Injectable()
export class ProcessingStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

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
    return this.db.transaction(async (tx) => {
      const [item] = await tx
        .select()
        .from(albumItems)
        .where(eq(albumItems.id, itemId))
        .for('update');
      if (!item) {
        return {
          applied: false,
          inUse: [],
          replaced: [],
          albumId: null,
          listed: false,
          uploadedBy: null,
        };
      }
      const before = await tx
        .select()
        .from(albumDerivatives)
        .where(eq(albumDerivatives.itemId, itemId));
      const [job] = await tx
        .delete(albumItemJobs)
        .where(
          and(eq(albumItemJobs.itemId, itemId), eq(albumItemJobs.token, token)),
        )
        .returning();
      if (!job) {
        return {
          applied: false,
          inUse: before.map(locationOf),
          replaced: [],
          albumId: item.albumId,
          listed: false,
          uploadedBy: item.uploadedBy,
        };
      }

      const replaced: S3Location[] = [];
      const after = new Map(before.map((row) => [row.kind, locationOf(row)]));
      for (const kind of ALBUM_DERIVATIVE_KINDS) {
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
          .insert(albumDerivatives)
          .values({ itemId, kind, ...values })
          .onConflictDoUpdate({
            target: [albumDerivatives.itemId, albumDerivatives.kind],
            set: values,
          });
        after.set(kind, { bucket: derivative.bucket, key: derivative.key });
      }
      if (replaced.length > 0) {
        await tx
          .insert(albumPendingDeletes)
          .values(replaced)
          .onConflictDoNothing();
      }

      const listed = after.has('thumb') && item.status !== 'ready';
      const display = made.display;
      await tx
        .update(albumItems)
        .set({
          ...(after.has('thumb') ? { status: 'ready' as const } : {}),
          ...(display
            ? { width: display.width ?? null, height: display.height ?? null }
            : {}),
        })
        .where(eq(albumItems.id, itemId));
      return {
        applied: true,
        inUse: [...after.values()],
        replaced,
        albumId: item.albumId,
        listed,
        uploadedBy: item.uploadedBy,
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
    return this.db.transaction(async (tx) => {
      // The item first, then its job, as completeItem takes them, so the two can't deadlock.
      const [locked] = await tx
        .select({ id: albumItems.id })
        .from(albumItems)
        .where(eq(albumItems.id, itemId))
        .for('update');
      if (!locked) return { applied: false, uploadedBy: null };
      const [job] = await tx
        .update(albumItemJobs)
        .set({ state: 'failed', error: error.slice(0, 4000) })
        .where(
          and(eq(albumItemJobs.itemId, itemId), eq(albumItemJobs.token, token)),
        )
        .returning({ itemId: albumItemJobs.itemId });
      if (!job) return { applied: false, uploadedBy: null };
      const [item] = await tx
        .update(albumItems)
        .set({
          status: sql`case when ${albumItems.status} = 'ready' then 'ready'::janktm_album.item_status else 'failed'::janktm_album.item_status end`,
        })
        .where(eq(albumItems.id, itemId))
        .returning({ uploadedBy: albumItems.uploadedBy });
      return { applied: true, uploadedBy: item?.uploadedBy ?? null };
    });
  }

  /** Takes deleted objects out of `pending_deletes`. */
  public async deleted(objects: S3Location[]): Promise<void> {
    if (objects.length === 0) return;
    await this.db
      .delete(albumPendingDeletes)
      .where(
        or(
          ...objects.map(({ bucket, key }) =>
            and(
              eq(albumPendingDeletes.bucket, bucket),
              eq(albumPendingDeletes.key, key),
            ),
          ),
        ),
      );
  }

  /** Objects waiting to be deleted since before `before`, oldest first. */
  public async pendingDeletes(
    before: Date,
    limit: number,
  ): Promise<S3Location[]> {
    return await this.db
      .select({
        bucket: albumPendingDeletes.bucket,
        key: albumPendingDeletes.key,
      })
      .from(albumPendingDeletes)
      .where(lt(albumPendingDeletes.createdAt, before))
      .orderBy(asc(albumPendingDeletes.createdAt))
      .limit(limit);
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
    const where: (SQL | undefined)[] = [
      after ? gt(albumItems.id, after) : undefined,
    ];
    if ('itemIds' in selector) {
      const ids = selector.itemIds.filter(isUuid);
      if (ids.length === 0) return Promise.resolve({ toQueue: [], next: null });
      where.push(inArray(albumItems.id, ids));
    } else {
      if (selector.kind) where.push(eq(albumItems.kind, selector.kind));
      if (selector.album) {
        where.push(
          inArray(
            albumItems.albumId,
            this.db
              .select({ id: albumAlbums.id })
              .from(albumAlbums)
              .where(eq(albumAlbums.slug, selector.album)),
          ),
        );
      }
    }
    const limit =
      'itemIds' in selector ? selector.itemIds.length : REPROCESS_PAGE;
    return this.db.transaction(async (tx) => {
      const items = await tx
        .select()
        .from(albumItems)
        .where(and(...where))
        .orderBy(asc(albumItems.id))
        .limit(limit);
      const toQueue: JobInput[] = [];
      for (const item of items) {
        const applicable = derivativesFor(item.kind, item.motionKey !== null);
        const derivatives = requested
          ? applicable.filter((kind) => requested.includes(kind))
          : applicable;
        if (derivatives.length === 0) continue;
        toQueue.push(await newJob(tx, item, derivatives));
      }
      const last = items.at(-1);
      return {
        toQueue,
        next:
          'itemIds' in selector || !last || items.length < limit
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
    .insert(albumItemJobs)
    .values({ itemId: item.id, ...values })
    .onConflictDoUpdate({ target: albumItemJobs.itemId, set: values });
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
