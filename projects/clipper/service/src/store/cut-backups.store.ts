import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import { clipperCutBackups, clipperCuts } from '@projects/clipper-db-schema';

/** Longer than a job ever waits or runs: one queued before this was lost. */
const LOST_AFTER_MS = 6 * 60 * 60 * 1000;
/** How long a failed backup or delete waits to be tried again. */
const RETRY_AFTER_MS = 24 * 60 * 60 * 1000;

const b = clipperCutBackups;

/** A backup to queue: what to copy, and where. */
export type BackupClaim = {
  cutId: string;
  attempt: number;
  source: { bucket: string; key: string };
  /** At the same key. */
  destination: { bucket: string };
  sizeBytes: number;
};

/** A backup to delete. */
export type DeleteClaim = {
  cutId: string;
  attempt: number;
  bucket: string;
  key: string;
};

/** What the hourly job has to queue. */
export type DueBackups = { toBackUp: string[]; toDelete: string[] };

/**
 * Kept cuts' copies in the backup store. Each row has at most one job queued, and queueing one takes
 * a claim: it moves the row's attempt on, so it's queued once however many ask, and a result that
 * isn't the latest attempt's can't end a later one.
 */
@Injectable()
export class CutBackupsStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  /** Null for a cut that isn't kept, or is backed up already or about to be. */
  async claimBackup(
    cutId: string,
    bucket: string,
  ): Promise<BackupClaim | null> {
    return await this.db.transaction(async (tx) => {
      // Deleting the cut locks it too, so a cut being deleted isn't backed up behind its back.
      const [cut] = await tx
        .select()
        .from(clipperCuts)
        .where(eq(clipperCuts.id, cutId))
        .for('no key update');
      if (!cut || cut.keptAt === null) return null;
      const now = new Date();
      const [row] = await tx
        .insert(b)
        .values({ cutId, bucket, key: cut.videoKey, attempt: 1, queuedAt: now })
        .onConflictDoUpdate({
          target: b.cutId,
          set: { bucket, attempt: sql`${b.attempt} + 1`, queuedAt: now },
          setWhere: and(isNull(b.backedUpAt), notQueued(now)),
        })
        .returning({ attempt: b.attempt });
      if (!row) return null;
      return {
        cutId,
        attempt: row.attempt,
        source: { bucket: cut.videoBucket, key: cut.videoKey },
        destination: { bucket },
        sizeBytes: cut.sizeBytes,
      };
    });
  }

  /**
   * Null for a backup whose cut is still there, or that's deleted already or about to be. One whose
   * backup is still queued is null too: it's claimed once that's over.
   */
  async claimDelete(cutId: string): Promise<DeleteClaim | null> {
    const now = new Date();
    const [row] = await this.db
      .update(b)
      .set({ attempt: sql`${b.attempt} + 1`, queuedAt: now })
      .where(
        and(
          eq(b.cutId, cutId),
          isNotNull(b.deleteRequestedAt),
          isNull(b.deletedAt),
          notQueued(now),
        ),
      )
      .returning({
        cutId: b.cutId,
        attempt: b.attempt,
        bucket: b.bucket,
        key: b.key,
      });
    return row ?? null;
  }

  /** Gives a claim back, for a job that couldn't be queued. */
  async release(cutId: string, attempt: number): Promise<void> {
    await this.db
      .update(b)
      .set({ queuedAt: null })
      .where(and(eq(b.cutId, cutId), eq(b.attempt, attempt)));
  }

  /**
   * Saves a backup that was made, whichever attempt made it: the copy is there either way. That
   * includes one whose delete already ran, so the row then wants deleting again.
   */
  async record(
    cutId: string,
    copy: {
      sizeBytes: number;
      checksumCrc64nvme: string;
      storageClass: string;
    },
  ): Promise<void> {
    await this.db
      .update(b)
      .set({
        ...copy,
        backedUpAt: new Date(),
        queuedAt: null,
        failedAt: null,
        error: null,
        deletedAt: null,
      })
      .where(eq(b.cutId, cutId));
  }

  /** Saves that a backup's copy is gone, if this is the latest attempt. */
  async recordDelete(cutId: string, attempt: number): Promise<void> {
    await this.db
      .update(b)
      .set({
        deletedAt: new Date(),
        queuedAt: null,
        failedAt: null,
        error: null,
      })
      .where(and(eq(b.cutId, cutId), eq(b.attempt, attempt)));
  }

  /** Saves that a backup or a delete failed for good, if it's the latest attempt. */
  async fail(cutId: string, attempt: number, error: string): Promise<void> {
    await this.db
      .update(b)
      .set({ queuedAt: null, failedAt: new Date(), error })
      .where(and(eq(b.cutId, cutId), eq(b.attempt, attempt)));
  }

  /** When backups or deletes last worked and last failed. */
  async lastResults(): Promise<{
    lastOkAt: Date | null;
    lastFailedAt: Date | null;
  }> {
    const [row] = await this.db
      .select({
        lastOkAt: sql`max(greatest(${b.backedUpAt}, ${b.deletedAt}))`.mapWith(
          b.backedUpAt,
        ),
        lastFailedAt: sql`max(${b.failedAt})`.mapWith(b.failedAt),
      })
      .from(b);
    return {
      lastOkAt: row?.lastOkAt ?? null,
      lastFailedAt: row?.lastFailedAt ?? null,
    };
  }

  /**
   * Up to `limit` kept cuts with no backup and deleted cuts whose backup is still there, with
   * nothing queued for them: ones never queued, that couldn't be, or whose job was lost, then ones
   * that failed over a day ago.
   */
  async due(limit: number): Promise<DueBackups> {
    const now = new Date();
    const ready = and(
      notQueued(now),
      or(
        isNull(b.failedAt),
        lt(b.failedAt, new Date(now.getTime() - RETRY_AFTER_MS)),
      ),
    );
    const failedLast = sql`${b.failedAt} asc nulls first`;
    const toDelete = await this.db
      .select({ cutId: b.cutId })
      .from(b)
      .where(and(isNotNull(b.deleteRequestedAt), isNull(b.deletedAt), ready))
      .orderBy(failedLast, asc(b.cutId))
      .limit(limit);
    const toBackUp = await this.db
      .select({ cutId: clipperCuts.id })
      .from(clipperCuts)
      .leftJoin(b, eq(b.cutId, clipperCuts.id))
      .where(
        and(
          isNotNull(clipperCuts.keptAt),
          or(isNull(b.cutId), and(isNull(b.backedUpAt), ready)),
        ),
      )
      .orderBy(failedLast, asc(clipperCuts.id))
      .limit(limit - toDelete.length);
    return {
      toBackUp: toBackUp.map(({ cutId }) => cutId),
      toDelete: toDelete.map(({ cutId }) => cutId),
    };
  }
}

/** Nothing is queued for the row, or what was has been lost. */
function notQueued(now: Date) {
  return or(
    isNull(b.queuedAt),
    lt(b.queuedAt, new Date(now.getTime() - LOST_AFTER_MS)),
  );
}
