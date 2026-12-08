import { Inject, Injectable } from '@nestjs/common';
import { and, asc, eq, gt, inArray, notInArray, sql } from 'drizzle-orm';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import type {
  ClipJob,
  ClipJobState,
  RunOptions,
  RunSource,
  Segment,
} from '@projects/clipper-contracts';
import {
  clipperClipJobAttempts,
  clipperClipJobs,
  clipperClips,
  clipperRuns,
  clipperSegments,
} from '@projects/clipper-db-schema';

import { formatRecordedAt, isUuid } from './db';
import { toSegment } from './pipeline.store';
import { FINAL_STAGES, lockRun, runSummary, type RunSummary } from './shared';

/** Runs: batches of clips analyzed with the same options. */
@Injectable()
export class RunsStore {
  constructor(@Inject(UNIVERSE_DB) private readonly db: UniverseDb) {}

  async summary(runId: string): Promise<RunSummary | null> {
    return isUuid(runId) ? await runSummary(this.db, runId) : null;
  }

  /**
   * A new run of another run's clips, with these options: one queued clip job per clip. Returns the
   * new run's ID and its clip jobs, to queue.
   */
  async rerun(
    fromRunId: string,
    run: {
      options: RunOptions;
      promptVersion: number;
      source: RunSource;
      label?: string;
    },
  ): Promise<{ runId: string; clipJobIds: string[] } | null> {
    if (!isUuid(fromRunId)) return null;
    return await this.db.transaction(async (tx) => {
      const [from] = await tx
        .select({ id: clipperRuns.id })
        .from(clipperRuns)
        .where(eq(clipperRuns.id, fromRunId));
      if (!from) return null;
      const [created] = await tx
        .insert(clipperRuns)
        .values({ ...run, label: run.label ?? null })
        .returning({ id: clipperRuns.id });
      if (!created) throw new Error('Inserting a run returned nothing');
      const jobs = await tx.execute<{ id: string }>(sql`
        insert into ${clipperClipJobs} (run_id, clip_id)
        select ${created.id}, ${clipperClipJobs.clipId} from ${clipperClipJobs}
        where ${clipperClipJobs.runId} = ${from.id}
        order by ${clipperClipJobs.id}
        returning id`);
      return { runId: created.id, clipJobIds: jobs.map((job) => job.id) };
    });
  }

  /**
   * Stops a running run: its queued clip jobs are cancelled, and ones that start later are skipped.
   * Clip jobs already processing finish. Returns how many it cancelled; a run that isn't running is
   * left as it is.
   */
  async cancel(runId: string): Promise<{ cancelledJobs: number } | null> {
    if (!isUuid(runId)) return null;
    return await this.db.transaction(async (tx) => {
      const run = await lockRun(tx, runId);
      if (!run) return null;
      const summary = await runSummary(tx, runId);
      if (summary?.status !== 'running') return { cancelledJobs: 0 };
      await tx
        .update(clipperRuns)
        .set({ cancelledAt: new Date() })
        .where(eq(clipperRuns.id, runId));
      const cancelled = await tx
        .update(clipperClipJobs)
        .set({ state: 'cancelled', finishedAt: new Date() })
        .where(
          and(
            eq(clipperClipJobs.runId, runId),
            eq(clipperClipJobs.state, 'queued'),
          ),
        )
        .returning({ id: clipperClipJobs.id });
      // Clips those were taking through the pipeline end there: their jobs are taken out of the
      // queue, so no finalize job will.
      await tx
        .update(clipperClips)
        .set({ pipelineStage: 'cancelled', pipelineUpdatedAt: new Date() })
        .where(
          and(
            inArray(
              clipperClips.pipelineClipJobId,
              tx
                .select({ id: clipperClipJobs.id })
                .from(clipperClipJobs)
                .where(
                  and(
                    eq(clipperClipJobs.runId, runId),
                    eq(clipperClipJobs.state, 'cancelled'),
                  ),
                ),
            ),
            notInArray(clipperClips.pipelineStage, [...FINAL_STAGES]),
          ),
        );
      return { cancelledJobs: cancelled.length };
    });
  }

  /** A page of a run's clip jobs, in the order they were added, with their clips and results. */
  async clipJobs(
    runId: string,
    {
      state,
      cursor,
      limit,
    }: { state?: ClipJobState; cursor?: string; limit: number },
  ): Promise<{ clipJobs: ClipJob[]; cursor: string | null } | null> {
    if (!(await this.summary(runId))) return null;
    if (cursor !== undefined && !isUuid(cursor)) {
      return { clipJobs: [], cursor: null };
    }
    const attempts = this.db
      .select({
        clipJobId: clipperClipJobAttempts.clipJobId,
        attempts: sql<number>`count(*)`.mapWith(Number).as('attempts'),
        costUsd:
          sql<number>`coalesce(sum(${clipperClipJobAttempts.costUsd}), 0)`
            .mapWith(Number)
            .as('cost_usd'),
        // The attempt that finished it is the only one with a latency.
        latencyMs: sql<
          number | null
        >`max(${clipperClipJobAttempts.latencyMs})`.as('latency_ms'),
      })
      .from(clipperClipJobAttempts)
      .groupBy(clipperClipJobAttempts.clipJobId)
      .as('attempts');
    const rows = await this.db
      .select({
        job: clipperClipJobs,
        clip: clipperClips,
        attempts: attempts.attempts,
        costUsd: attempts.costUsd,
        latencyMs: attempts.latencyMs,
      })
      .from(clipperClipJobs)
      .innerJoin(clipperClips, eq(clipperClipJobs.clipId, clipperClips.id))
      .leftJoin(attempts, eq(attempts.clipJobId, clipperClipJobs.id))
      .where(
        and(
          eq(clipperClipJobs.runId, runId),
          state && eq(clipperClipJobs.state, state),
          cursor !== undefined ? gt(clipperClipJobs.id, cursor) : undefined,
        ),
      )
      .orderBy(asc(clipperClipJobs.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);

    const found = page.filter(({ job }) => job.outcome === 'found');
    const segments = new Map<string, Segment[]>();
    if (found.length > 0) {
      const segmentRows = await this.db
        .select()
        .from(clipperSegments)
        .where(
          inArray(
            clipperSegments.clipJobId,
            found.map(({ job }) => job.id),
          ),
        )
        .orderBy(asc(clipperSegments.index));
      for (const row of segmentRows) {
        const list = segments.get(row.clipJobId) ?? [];
        list.push(toSegment(row));
        segments.set(row.clipJobId, list);
      }
    }

    return {
      clipJobs: page.map(({ job, clip, ...totals }) => ({
        clipJobId: job.id,
        state: job.state,
        attempts: totals.attempts ?? 0,
        ...(job.outcome === 'found' && {
          outcome: { status: 'found', segments: segments.get(job.id) ?? [] },
        }),
        ...(job.outcome === 'not_found' && {
          outcome: { status: 'not_found', reason: job.notFoundReason ?? '' },
        }),
        ...(job.error !== null && { error: job.error }),
        costUsd: totals.costUsd ?? 0,
        ...(totals.latencyMs !== null && { latencyMs: totals.latencyMs }),
        clip: {
          clipId: clip.id,
          durationSec: clip.durationSec,
          originalPath: clip.originalPath,
          ...(clip.game !== null && { game: clip.game }),
          ...(clip.recordedAt !== null && {
            recordedAt: formatRecordedAt(clip.recordedAt),
          }),
        },
      })),
      cursor: rows.length > limit ? (page.at(-1)?.job.id ?? null) : null,
    };
  }
}
