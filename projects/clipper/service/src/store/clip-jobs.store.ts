import { Inject, Injectable } from '@nestjs/common';
import { and, eq, gte, lt, max, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import type {
  Outcome,
  RunSource,
  TokenUsage,
} from '@projects/clipper-contracts';
import {
  clipperClipJobAttempts,
  clipperClipJobs,
  clipperClips,
  clipperSegments,
} from '@projects/clipper-db-schema';

import type { S3Object } from './clips.store';
import { type Db, isUuid, type Tx } from './db';
import { rawOf } from './pipeline.store';
import {
  lockClipJob,
  moveClipJob,
  runSummary,
  type RunSummary,
  setPipelineStage,
} from './shared';

const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * An attempt takes a few minutes at most (two Gemini calls with a 3-minute timeout each), so a clip
 * job processing for longer than this has lost its worker: see failStuck.
 */
const STUCK_AFTER_MS = 30 * 60 * 1000;
const STUCK_BATCH = 100;

export type Started =
  | {
      status: 'proceed';
      clipJobId: string;
      /** This attempt's number, from 1, which complete and fail take back. */
      attempt: number;
      runSource: RunSource;
      /** The run's, as stored: parse them before trusting them. */
      options: Record<string, unknown>;
      promptVersion: number;
      clip: {
        clipId: string;
        /** Where the proxy is. */
        bucket: string;
        key: string;
        durationSec: number;
        game?: string;
        /** For the pipeline, which cuts the moments out of it. */
        raw?: S3Object;
      };
    }
  | { status: 'skip'; reason: string }
  | { status: 'over_cap'; spentUsd: number; resumeAt: number };

/** What ending an attempt did to its run: whether it finished it, and the run if so. */
export type Ended = { runFinished: boolean; run: RunSummary | null };

/** Clip jobs as the analyze worker takes them, and the attempts it makes at each. */
@Injectable()
export class ClipJobsStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  /**
   * Called as the analyze worker picks up a clip job. Says whether to go ahead, and if so, with
   * what: the clip and its run's options are read here rather than carried in the queue, so a
   * cancelled run's jobs are skipped and a job never runs with stale options. Going ahead starts an
   * attempt. Once today's (UTC) spend reaches `dailySpendLimitUsd`, jobs wait for tomorrow.
   */
  async start(clipJobId: string, dailySpendLimitUsd: number): Promise<Started> {
    return await this.db.transaction(async (tx): Promise<Started> => {
      const locked = isUuid(clipJobId) && (await lockClipJob(tx, clipJobId));
      if (!locked) return { status: 'skip', reason: 'no such clip job' };
      const { run, job } = locked;
      if (job.state !== 'queued' && job.state !== 'processing') {
        return { status: 'skip', reason: `clip job is ${job.state}` };
      }
      const [clip] = await tx
        .select()
        .from(clipperClips)
        .where(eq(clipperClips.id, job.clipId));
      if (!clip) return { status: 'skip', reason: 'its clip is gone' };
      if (clip.proxyBucket === null || clip.proxyKey === null) {
        return { status: 'skip', reason: 'clip has no proxy' };
      }
      if (run.cancelledAt !== null) {
        await moveClipJob(tx, run, job, 'cancelled', {
          finishedAt: new Date(),
        });
        return { status: 'skip', reason: 'run was cancelled' };
      }

      const today = startOfUtcDay(Date.now());
      const spentUsd = await spentSince(tx, today);
      if (spentUsd >= dailySpendLimitUsd) {
        // Left processing by an attempt that was lost: it's waiting now, not running, so failStuck
        // mustn't take it for stuck while it waits for tomorrow.
        if (job.state === 'processing') {
          await moveClipJob(tx, run, job, 'queued');
        }
        return { status: 'over_cap', spentUsd, resumeAt: today + DAY_MS };
      }

      const [last] = await tx
        .select({ attempt: max(clipperClipJobAttempts.attempt) })
        .from(clipperClipJobAttempts)
        .where(eq(clipperClipJobAttempts.clipJobId, job.id));
      const attempt = (last?.attempt ?? 0) + 1;
      const startedAt = new Date();
      await tx
        .insert(clipperClipJobAttempts)
        .values({ clipJobId: job.id, attempt, startedAt });
      if (job.state === 'queued') {
        await moveClipJob(tx, run, job, 'processing', { startedAt });
      } else {
        // A retry after the worker died mid-attempt: it never got to say so.
        await tx
          .update(clipperClipJobs)
          .set({ startedAt })
          .where(eq(clipperClipJobs.id, job.id));
      }
      await setPipelineStage(tx, job, 'analyzing');
      return {
        status: 'proceed',
        clipJobId: job.id,
        attempt,
        runSource: run.source,
        options: run.options,
        promptVersion: run.promptVersion,
        clip: {
          clipId: clip.id,
          bucket: clip.proxyBucket,
          key: clip.proxyKey,
          durationSec: clip.durationSec,
          ...(clip.game !== null && { game: clip.game }),
          raw: rawOf(clip),
        },
      };
    });
  }

  /**
   * An attempt found its answer. If the clip job finished some other way meanwhile (a stalled
   * attempt's twin), only what the attempt cost is kept.
   */
  async complete({
    clipJobId,
    attempt,
    outcome,
    usage,
    costUsd,
    latencyMs,
  }: {
    clipJobId: string;
    attempt: number;
    outcome: Outcome;
    usage: TokenUsage;
    costUsd: number;
    latencyMs: number;
  }): Promise<Ended> {
    return await this.db.transaction(async (tx): Promise<Ended> => {
      const locked = await lockClipJob(tx, clipJobId);
      if (!locked) throw new Error(`No clip job ${clipJobId}`);
      const { run, job } = locked;
      await recordAttempt(tx, job.id, attempt, usage, costUsd, {
        latencyMs,
        error: null,
      });
      if (job.state !== 'processing') return { runFinished: false, run: null };

      if (outcome.status === 'found') {
        await tx
          .insert(clipperSegments)
          .values(
            outcome.segments.map((segment, index) => ({
              clipJobId: job.id,
              index,
              ...segment,
            })),
          )
          .onConflictDoNothing({
            target: [clipperSegments.clipJobId, clipperSegments.index],
          });
      }
      const { runFinished } = await moveClipJob(tx, run, job, 'done', {
        outcome: outcome.status,
        notFoundReason: outcome.status === 'not_found' ? outcome.reason : null,
        error: null,
        finishedAt: new Date(),
      });
      // With nothing found, the pipeline's finalize job ends it in a moment.
      if (outcome.status === 'found') {
        await setPipelineStage(tx, job, 'cutting');
      }
      return {
        runFinished,
        run: runFinished ? await runSummary(tx, run.id) : null,
      };
    });
  }

  /**
   * An attempt failed. With `willRetry` the clip job goes back to queued for the next one. Only the
   * latest attempt can do that: a stalled attempt that BullMQ already gave to another worker can
   * still fail late, and mustn't undo the attempt that replaced it.
   */
  async fail({
    clipJobId,
    attempt,
    error,
    willRetry,
    usage,
    costUsd,
  }: {
    clipJobId: string;
    attempt: number;
    error: string;
    willRetry: boolean;
    usage: TokenUsage;
    costUsd: number;
  }): Promise<Ended> {
    return await this.db.transaction(async (tx): Promise<Ended> => {
      const locked = await lockClipJob(tx, clipJobId);
      if (!locked) throw new Error(`No clip job ${clipJobId}`);
      const { run, job } = locked;
      await recordAttempt(tx, job.id, attempt, usage, costUsd, { error });
      const [latest] = await tx
        .select({ attempt: max(clipperClipJobAttempts.attempt) })
        .from(clipperClipJobAttempts)
        .where(eq(clipperClipJobAttempts.clipJobId, job.id));
      if (job.state !== 'processing' || latest?.attempt !== attempt) {
        return { runFinished: false, run: null };
      }
      const to = !willRetry
        ? 'failed'
        : run.cancelledAt !== null
          ? 'cancelled'
          : 'queued';
      const { runFinished } = await moveClipJob(tx, run, job, to, {
        error,
        ...(to !== 'queued' && { finishedAt: new Date() }),
      });
      return {
        runFinished,
        run: runFinished ? await runSummary(tx, run.id) : null,
      };
    });
  }

  /**
   * Fails clip jobs whose worker stopped reporting on them, so their runs can finish: one that died
   * on its last attempt, or couldn't save the result and ran out of retries. Returns how many.
   */
  async failStuck(): Promise<number> {
    const stuckBefore = new Date(Date.now() - STUCK_AFTER_MS);
    const stuck = await this.db
      .select({ id: clipperClipJobs.id })
      .from(clipperClipJobs)
      .where(
        and(
          eq(clipperClipJobs.state, 'processing'),
          lt(clipperClipJobs.startedAt, stuckBefore),
        ),
      )
      .limit(STUCK_BATCH);
    let failed = 0;
    for (const { id } of stuck) {
      await this.db.transaction(async (tx) => {
        const locked = await lockClipJob(tx, id);
        // Checked again under the lock: it may have finished, or started again, since.
        if (
          !locked ||
          locked.job.state !== 'processing' ||
          !locked.job.startedAt ||
          locked.job.startedAt >= stuckBefore
        ) {
          return;
        }
        const { run, job } = locked;
        await moveClipJob(tx, run, job, 'failed', {
          error: `No result after ${STUCK_AFTER_MS / 60_000} minutes; the worker running it was lost${job.error ? ` (last error: ${job.error})` : ''}`,
          finishedAt: new Date(),
        });
        failed++;
      });
    }
    return failed;
  }
}

/** The start of the UTC day `at` is in. */
export function startOfUtcDay(at: number): number {
  return Math.floor(at / DAY_MS) * DAY_MS;
}

/** What every attempt that ended since `since` cost: today's spend, for the daily cap. */
async function spentSince(db: Db, since: number): Promise<number> {
  const [row] = await db
    .select({
      usd: sql<number>`coalesce(sum(${clipperClipJobAttempts.costUsd}), 0)`.mapWith(
        Number,
      ),
    })
    .from(clipperClipJobAttempts)
    .where(gte(clipperClipJobAttempts.finishedAt, new Date(since)));
  return row?.usd ?? 0;
}

/**
 * Ends an attempt with what its Gemini calls cost. Each report is of calls not reported before, so
 * one that comes again for the same attempt (an attempt that finished late, say) adds to it: spend is
 * never undercounted.
 */
async function recordAttempt(
  tx: Tx,
  clipJobId: string,
  attempt: number,
  usage: TokenUsage,
  costUsd: number,
  end: { latencyMs?: number; error: string | null },
): Promise<void> {
  // `clip_job_attempts.column` is the row already there; `excluded.column` is this report's.
  const added = (column: string) =>
    sql.raw(`clip_job_attempts.${column} + excluded.${column}`);
  await tx
    .insert(clipperClipJobAttempts)
    .values({
      clipJobId,
      attempt,
      inputTokens: usage.input,
      audioInputTokens: usage.audioInput,
      outputTokens: usage.output,
      thinkingTokens: usage.thinking,
      costUsd,
      latencyMs: end.latencyMs ?? null,
      error: end.error,
      finishedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [
        clipperClipJobAttempts.clipJobId,
        clipperClipJobAttempts.attempt,
      ],
      set: {
        inputTokens: added('input_tokens'),
        audioInputTokens: added('audio_input_tokens'),
        outputTokens: added('output_tokens'),
        thinkingTokens: added('thinking_tokens'),
        costUsd: added('cost_usd'),
        latencyMs: sql.raw(
          'coalesce(excluded.latency_ms, clip_job_attempts.latency_ms)',
        ),
        error: sql.raw('excluded.error'),
        // Kept from the first report, so a late one's cost doesn't move the rest into today's.
        finishedAt: sql.raw(
          'coalesce(clip_job_attempts.finished_at, excluded.finished_at)',
        ),
      },
    });
}
