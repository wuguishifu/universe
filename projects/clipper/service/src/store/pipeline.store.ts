import { Inject, Injectable } from '@nestjs/common';
import { and, asc, desc, eq, isNull, lt, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import {
  createCutThumbnailS3Key,
  type CutVisibility,
  type PipelineStage,
  type RunOptions,
  type Segment,
} from '@projects/clipper-contracts';
import {
  clipperClipJobs,
  clipperClips,
  clipperCuts,
  clipperRuns,
  clipperSegments,
} from '@projects/clipper-db-schema';

import type { S3Object } from './clips.store';
import { type ClipRow, type Db, isUuid, type RunRow, type Tx } from './db';
import { settingsOf } from './settings.store';
import {
  FINAL_STAGES,
  lockClipJob,
  moveClipJob,
  isOpen,
  stageOf,
} from './shared';

/** A cut file, as the pipeline's finalize job reports it. */
export type CutFile = {
  /** The segment's place in the clip job's outcome. */
  index: number;
  bucket: string;
  key: string;
  sizeBytes: number;
  durationSec?: number;
  width?: number;
  height?: number;
  /** Missing from a cut made before cuts had thumbnails; it points where one would be. */
  thumbnail?: { bucket: string; key: string };
  /** Missing from a cut made before cuts had embeds, or whose size couldn't be probed. */
  embed?: {
    bucket: string;
    key: string;
    sizeBytes: number;
    width: number;
    height: number;
  };
};

export type FinishResult =
  | { kind: 'cut'; cuts: CutFile[] }
  | { kind: 'skipped' }
  | { kind: 'failed'; error: string };

export type Added = {
  clipJobId: string;
  runId: string;
  runCreated: boolean;
  stage: PipelineStage;
  /** Whether to queue the pipeline's flow: only while its clip job is still queued. */
  queue: boolean;
  /**
   * Whether to queue its cut: its moments were found before its original was uploaded (this moved
   * it from 'awaiting_original' to 'cutting'), or it's already 'cutting'. Queueing a cut that's
   * already queued is a no-op, so a `process` whose cut couldn't be queued is retried by the next.
   */
  cut: boolean;
  /** Who makes the clip's proxy now: `proxySource`, unless its recorder's is already in use. */
  proxySource: 'desktop' | 'ffmpeg';
};

/** What the pipeline's `analyzed` job does next, once analysis is over. */
export type Analyzed =
  /** The clip has been sent through again since, or its time through has already ended. */
  | { kind: 'gone' }
  /** Moments found and the original is uploaded: queue the cut (again, for a retry). */
  | { kind: 'cut' }
  /** Moments found, but the original isn't uploaded yet: its `process` queues the cut. */
  | { kind: 'awaiting_original' }
  /** Nothing found, cancelled or failed: end its time through the pipeline. */
  | { kind: 'end' };

/** Clips' times through the pipeline: proxy, analyze, cut, finalize. */
@Injectable()
export class PipelineStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  /**
   * Sends a recording through the pipeline: saves where its original (once uploaded) and proxy are
   * and who makes the proxy (a recorder that uploaded one, or the pipeline's ffmpeg step), and
   * gives it a clip job in the 'auto' run with these options and prompt version (made if there
   * isn't one, so changing either starts a new run). A clip that's been through with these options
   * isn't queued again, while a retried request (the flow may not have been added) is, which is a
   * no-op for a flow already in Redis.
   */
  async add({
    clip,
    raw,
    proxy,
    proxySource,
    options,
    promptVersion,
  }: {
    clip: ClipRow;
    /** Missing when a recorder's proxy starts it before its original is uploaded. */
    raw?: S3Object;
    /** Where the ffmpeg step writes the proxy; only saved when it makes it. */
    proxy: { bucket: string; key: string };
    proxySource: 'desktop' | 'ffmpeg';
    options: RunOptions;
    promptVersion: number;
  }): Promise<Added> {
    return await this.db.transaction(async (tx) => {
      const { run, created } = await autoRun(tx, options, promptVersion);
      await tx
        .insert(clipperClipJobs)
        .values({ runId: run.id, clipId: clip.id })
        .onConflictDoNothing({
          target: [clipperClipJobs.runId, clipperClipJobs.clipId],
        });
      const [found] = await tx
        .select({ id: clipperClipJobs.id })
        .from(clipperClipJobs)
        .where(
          and(
            eq(clipperClipJobs.runId, run.id),
            eq(clipperClipJobs.clipId, clip.id),
          ),
        );
      // Its state is read under its lock (before the clip's, as everywhere), so an `analyzed`
      // that ends it meanwhile is either seen here or sees this clip pointing at it.
      const job = found && (await lockClipJob(tx, found.id))?.job;
      const [current] = await tx
        .select()
        .from(clipperClips)
        .where(eq(clipperClips.id, clip.id))
        .for('no key update');
      if (!job || !current) throw new Error(`Clip ${clip.id} vanished`);

      let stage = current.pipelineStage;
      // Its moments were found before its original was here; now it is, they can be cut.
      const awaited =
        current.pipelineClipJobId === job.id && stage === 'awaiting_original';
      if (awaited) stage = 'cutting';
      const sent =
        current.pipelineClipJobId === job.id
          ? {}
          : {
              // New, or sent through again with other options: it starts over.
              pipelineClipJobId: job.id,
              pipelineStage: (stage =
                job.state === 'queued' ? 'proxying' : stageOf(job)),
              pipelineFailedStage: null,
              pipelineError: null,
              pipelineUpdatedAt: new Date(),
            };
      // Whatever got it there (its original just arrived, a retry, or sent again to a clip job
      // that had already found its moments), a clip that's 'cutting' has its cut queued.
      const cut = stage === 'cutting';
      // A recorder's proxy accepted since the caller read the clip, and already sent through with
      // it, stays the clip's: its flow has no ffmpeg step, so none makes another.
      const source =
        current.proxySource === 'desktop' &&
        current.pipelineClipJobId === job.id
          ? 'desktop'
          : proxySource;
      await tx
        .update(clipperClips)
        .set({
          ...(raw && {
            rawBucket: raw.bucket,
            rawKey: raw.key,
            rawSizeBytes: raw.sizeBytes,
          }),
          // A recorder's proxy is where `acceptProxy` recorded it.
          ...(source === 'ffmpeg' && {
            proxyBucket: proxy.bucket,
            proxyKey: proxy.key,
          }),
          proxySource: source,
          ...sent,
          ...(awaited && {
            pipelineStage: stage,
            pipelineUpdatedAt: new Date(),
          }),
        })
        .where(eq(clipperClips.id, clip.id));
      return {
        clipJobId: job.id,
        runId: run.id,
        runCreated: created,
        stage: stage ?? 'proxying',
        queue: job.state === 'queued',
        cut,
        proxySource: source,
      };
    });
  }

  /**
   * After a clip job's analysis (from the pipeline's `analyzed` job): moves a clip whose moments
   * were found on to 'cutting' if its original is uploaded, or to 'awaiting_original' if it isn't.
   * Under the clip's lock, like `add`, so exactly one of them sees both the moments and the
   * original. Safe to retry.
   */
  async analyzed(clipJobId: string): Promise<Analyzed> {
    return await this.db.transaction(async (tx) => {
      const locked = isUuid(clipJobId) && (await lockClipJob(tx, clipJobId));
      if (!locked) throw new Error(`No clip job ${clipJobId}`);
      const { job } = locked;
      const [clip] = await tx
        .select()
        .from(clipperClips)
        .where(eq(clipperClips.id, job.clipId))
        .for('no key update');
      if (
        !clip ||
        clip.pipelineClipJobId !== job.id ||
        !clip.pipelineStage ||
        FINAL_STAGES.includes(clip.pipelineStage)
      ) {
        return { kind: 'gone' };
      }
      if (job.state !== 'done' || job.outcome !== 'found')
        return { kind: 'end' };
      const original = rawOf(clip) !== undefined && clip.rawDeletedAt === null;
      const stage: PipelineStage = original ? 'cutting' : 'awaiting_original';
      if (clip.pipelineStage !== stage) {
        await tx
          .update(clipperClips)
          .set({ pipelineStage: stage, pipelineUpdatedAt: new Date() })
          .where(eq(clipperClips.id, clip.id));
      }
      return { kind: original ? 'cut' : 'awaiting_original' };
    });
  }

  /** Clip jobs whose clips have been at `stage` since before `before`. */
  async atStageSince(stage: PipelineStage, before: Date): Promise<string[]> {
    const rows = await this.db
      .select({ clipJobId: clipperClips.pipelineClipJobId })
      .from(clipperClips)
      .where(
        and(
          eq(clipperClips.pipelineStage, stage),
          lt(clipperClips.pipelineUpdatedAt, before),
        ),
      );
    return rows.flatMap(({ clipJobId }) => (clipJobId ? [clipJobId] : []));
  }

  /**
   * Ends a clip's time through the pipeline, from its finalize job: with its cuts, with nothing to
   * cut (nothing found, or the run was cancelled), or failed. A clip job left unfinished (its proxy
   * failed, or its worker was lost) fails with it. Safe to retry.
   *
   * Its cuts start as the owner's settings say. Once it's ready or found nothing, it supersedes the
   * cuts of the clip's earlier clip jobs; a failed or cancelled one leaves them.
   */
  async finish(
    clipJobId: string,
    result: FinishResult,
    /** Ends it only if it's still at this stage, checked under its lock. */
    onlyAt?: PipelineStage,
  ): Promise<{
    stage: PipelineStage | null;
    superseded: boolean;
    /** The clip's owner. */
    userId: string | null;
  }> {
    return await this.db.transaction(async (tx) => {
      const locked = isUuid(clipJobId) && (await lockClipJob(tx, clipJobId));
      if (!locked) throw new Error(`No clip job ${clipJobId}`);
      const { run, job } = locked;
      const [clip] = await tx
        .select()
        .from(clipperClips)
        .where(eq(clipperClips.id, job.clipId))
        .for('no key update');
      if (!clip || clip.pipelineClipJobId !== job.id || !clip.pipelineStage) {
        // Sent through again since; that time's finalize job will end it.
        return { stage: null, superseded: true, userId: clip?.userId ?? null };
      }
      if (
        FINAL_STAGES.includes(clip.pipelineStage) ||
        (onlyAt !== undefined && clip.pipelineStage !== onlyAt)
      ) {
        return {
          stage: clip.pipelineStage,
          superseded: false,
          userId: clip.userId,
        };
      }

      let finished: {
        stage: PipelineStage;
        error?: string | null;
        failedAt?: PipelineStage;
      };
      if (result.kind === 'cut') {
        await insertCuts(tx, clip, job.id, job.runId, result.cuts);
        finished = { stage: 'ready' };
      } else if (result.kind === 'skipped') {
        const stage = stageOf(job);
        finished = FINAL_STAGES.includes(stage)
          ? { stage, error: stage === 'failed' ? job.error : null }
          : {
              stage: 'failed',
              failedAt: clip.pipelineStage,
              error: `Nothing was cut, but the clip job is ${job.state}`,
            };
      } else {
        if (isOpen(job.state)) {
          await moveClipJob(tx, run, job, 'failed', {
            error: result.error,
            finishedAt: new Date(),
          });
        }
        finished = {
          stage: 'failed',
          failedAt: clip.pipelineStage,
          // The clip job's own error says it better than the ffmpeg job that relayed it.
          error: job.state === 'failed' && job.error ? job.error : result.error,
        };
      }

      if (finished.stage === 'ready' || finished.stage === 'nothing_found') {
        // A cut its owner made by hand isn't the pipeline's to replace.
        await tx.execute(sql`
          update ${clipperCuts} set superseded_at = now()
          from ${clipperSegments}, ${clipperClipJobs}, ${clipperRuns}
          where ${clipperCuts.segmentId} = ${clipperSegments.id}
            and ${clipperSegments.clipJobId} = ${clipperClipJobs.id}
            and ${clipperClipJobs.runId} = ${clipperRuns.id}
            and ${clipperCuts.clipId} = ${clip.id}
            and ${clipperSegments.clipJobId} <> ${job.id}
            and ${clipperRuns.source} <> 'edit'
            and ${clipperCuts.supersededAt} is null`);
      }
      await tx
        .update(clipperClips)
        .set({
          pipelineStage: finished.stage,
          pipelineError: finished.error ?? null,
          pipelineFailedStage: finished.failedAt ?? null,
          pipelineUpdatedAt: new Date(),
        })
        .where(eq(clipperClips.id, clip.id));
      return { stage: finished.stage, superseded: false, userId: clip.userId };
    });
  }

  /**
   * A clip job's state and what it found, with its clip's original, for rebuilding the cut when an
   * analyze job is retried after its clip job was already done.
   */
  async saved(clipJobId: string): Promise<{
    state: string;
    runId: string;
    segments: Segment[];
    clip: { clipId: string; durationSec: number; raw?: S3Object };
  } | null> {
    if (!isUuid(clipJobId)) return null;
    const [row] = await this.db
      .select({ job: clipperClipJobs, clip: clipperClips })
      .from(clipperClipJobs)
      .innerJoin(clipperClips, eq(clipperClipJobs.clipId, clipperClips.id))
      .where(eq(clipperClipJobs.id, clipJobId));
    if (!row) return null;
    const segments = await this.db
      .select()
      .from(clipperSegments)
      .where(eq(clipperSegments.clipJobId, clipJobId))
      .orderBy(asc(clipperSegments.index));
    return {
      state: row.job.state,
      runId: row.job.runId,
      segments: segments.map(toSegment),
      clip: {
        clipId: row.clip.id,
        durationSec: row.clip.durationSec,
        raw: rawOf(row.clip),
      },
    };
  }
}

/**
 * The latest 'auto' run, if it has exactly these options and prompt version, or a new one. Only
 * the latest: going back to earlier options starts a new run rather than finding the old one,
 * where clips sent through since would already be done and never be cut again.
 */
async function autoRun(
  tx: Tx,
  options: RunOptions,
  promptVersion: number,
): Promise<{ run: RunRow; created: boolean }> {
  // Two clips sent at once mustn't both make a run.
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('clipper.auto_run'))`,
  );
  const [latest] = await tx
    .select()
    .from(clipperRuns)
    .where(and(eq(clipperRuns.source, 'auto'), isNull(clipperRuns.cancelledAt)))
    .orderBy(desc(clipperRuns.createdAt), desc(clipperRuns.id))
    .limit(1);
  if (
    latest &&
    latest.promptVersion === promptVersion &&
    canonical(latest.options) === canonical(options)
  ) {
    return { run: latest, created: false };
  }
  const [run] = await tx
    .insert(clipperRuns)
    .values({ label: 'pipeline', source: 'auto', options, promptVersion })
    .returning();
  if (!run) throw new Error('Inserting a run returned nothing');
  return { run, created: true };
}

/** The options as a string that's the same for equal options, whatever their keys' order. */
function canonical(options: Record<string, unknown>): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(options)
        .filter(([, value]) => value !== undefined)
        .sort(([a], [b]) => a.localeCompare(b)),
    ),
  );
}

/**
 * Inserts the cuts a clip job doesn't have yet (one per segment), so a retry adds nothing. They
 * start as `visibility`, or without it, as the owner's settings say.
 */
export async function insertCuts(
  tx: Tx,
  clip: ClipRow,
  clipJobId: string,
  runId: string,
  files: CutFile[],
  visibility?: CutVisibility,
): Promise<void> {
  const segments = await tx
    .select({
      id: clipperSegments.id,
      index: clipperSegments.index,
      title: clipperSegments.title,
    })
    .from(clipperSegments)
    .where(eq(clipperSegments.clipJobId, clipJobId));
  const byIndex = new Map(segments.map((segment) => [segment.index, segment]));
  const startsAs = visibility ?? (await defaultVisibility(tx, clip.userId));

  const rows = files.flatMap((file) => {
    const segment = byIndex.get(file.index);
    if (!segment) return [];
    const thumbnail = file.thumbnail ?? {
      bucket: file.bucket,
      key: createCutThumbnailS3Key(clip.id, runId, file.index),
    };
    return [
      {
        segmentId: segment.id,
        clipId: clip.id,
        title: segment.title,
        videoBucket: file.bucket,
        videoKey: file.key,
        thumbnailBucket: thumbnail.bucket,
        thumbnailKey: thumbnail.key,
        sizeBytes: file.sizeBytes,
        durationSec: file.durationSec ?? null,
        width: file.width ?? null,
        height: file.height ?? null,
        embedBucket: file.embed?.bucket ?? null,
        embedKey: file.embed?.key ?? null,
        embedSizeBytes: file.embed?.sizeBytes ?? null,
        embedWidth: file.embed?.width ?? null,
        embedHeight: file.embed?.height ?? null,
        visibility: startsAs,
      },
    ];
  });
  if (rows.length === 0) return;
  await tx
    .insert(clipperCuts)
    .values(rows)
    .onConflictDoNothing({ target: clipperCuts.segmentId });
}

/** What the user's new cuts start as. */
export async function defaultVisibility(
  db: Db,
  userId: string,
): Promise<CutVisibility> {
  return (await settingsOf(db, userId)).defaultCutVisibility;
}

export function rawOf(clip: ClipRow): S3Object | undefined {
  return clip.rawBucket !== null &&
    clip.rawKey !== null &&
    clip.rawSizeBytes !== null
    ? { bucket: clip.rawBucket, key: clip.rawKey, sizeBytes: clip.rawSizeBytes }
    : undefined;
}

export function toSegment(row: typeof clipperSegments.$inferSelect): Segment {
  return {
    startSec: row.startSec,
    endSec: row.endSec,
    title: row.title,
    category: row.category,
    confidence: row.confidence,
    reasoning: row.reasoning,
  };
}
