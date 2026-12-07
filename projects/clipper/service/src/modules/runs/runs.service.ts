import { Inject, Injectable } from '@nestjs/common';

import { TrackingService } from '@platform/analytics-client-nest';
import {
  CLIPPER_PRIORITY,
  CLIPPER_QUEUE_CONFIG,
  type ClipJob,
  type ClipJobState,
  type ClipperQueue,
  MAX_CLIPS_PER_REQUEST,
  type Run,
  type RunOptions,
  runOptionsSchema,
} from '@projects/clipper-contracts';

import { RunsStore } from '../../store/runs.store';
import { PROMPT_VERSION } from '../analysis/prompt';

@Injectable()
export class RunsService {
  constructor(
    private readonly runs: RunsStore,
    private readonly trackingService: TrackingService,
    @Inject(CLIPPER_QUEUE_CONFIG.analyze.queueName)
    private readonly queue: ClipperQueue<'analyze'>,
  ) {}

  /** A new run of the same clips with different options. */
  async rerun(
    runId: string,
    { options, label }: { options?: RunOptions; label?: string },
  ): Promise<
    { runId: string; queued: number; alreadyInRun: number } | 'not_found'
  > {
    // Stored with every default filled in, so runs can be compared on any option.
    const resolved = runOptionsSchema.parse(options ?? {});
    const created = await this.runs.rerun(runId, {
      options: resolved,
      promptVersion: PROMPT_VERSION,
      source: 'manual',
      label,
    });
    if (!created) return 'not_found';
    this.trackingService.trackEvent({
      name: 'clipper_run-created',
      properties: {
        runId: created.runId,
        source: 'manual',
        model: resolved.model,
        media: resolved.media,
      },
      extra: { options: resolved, promptVersion: PROMPT_VERSION, label },
    });

    // The job ID is the clip job's, so one that's already queued isn't added again.
    const { clipJobIds } = created;
    for (let i = 0; i < clipJobIds.length; i += MAX_CLIPS_PER_REQUEST) {
      await this.queue.addBulk(
        clipJobIds.slice(i, i + MAX_CLIPS_PER_REQUEST).map((clipJobId) => ({
          name: CLIPPER_QUEUE_CONFIG.analyze.jobName,
          data: { clipJobId, runId: created.runId },
          opts: { jobId: clipJobId, priority: CLIPPER_PRIORITY.manual },
        })),
      );
    }
    return { runId: created.runId, queued: clipJobIds.length, alreadyInRun: 0 };
  }

  async get(runId: string): Promise<Run | null> {
    const summary = await this.runs.summary(runId);
    if (!summary) return null;
    const { run } = summary;
    return {
      runId: run.id,
      ...(run.label !== null && { label: run.label }),
      source: run.source,
      options: runOptionsSchema.parse(run.options),
      promptVersion: run.promptVersion,
      status: summary.status,
      counts: summary.counts,
      found: summary.found,
      spendUsd: summary.spendUsd,
      createdAt: run.createdAt.toISOString(),
      ...(summary.finishedAt && {
        finishedAt: summary.finishedAt.toISOString(),
      }),
    };
  }

  async clipJobs(
    runId: string,
    query: { state?: ClipJobState; cursor?: string; limit: number },
  ): Promise<{ clipJobs: ClipJob[]; cursor: string | null } | null> {
    return await this.runs.clipJobs(runId, query);
  }

  /**
   * Cancels the run, then takes its jobs out of the queue. Any the worker picks up meanwhile are
   * skipped when they start (AnalyzeClipProcessor checks first).
   */
  async cancel(
    runId: string,
  ): Promise<{ cancelledJobs: number } | 'not_found'> {
    const cancelled = await this.runs.cancel(runId);
    if (!cancelled) return 'not_found';

    // Collected before removing any, since removing shifts the pages.
    const jobs = [];
    for (const state of ['prioritized', 'waiting', 'delayed'] as const) {
      for (let start = 0; ; start += 1000) {
        const page = await this.queue.getJobs([state], start, start + 999);
        if (page.length === 0) break;
        jobs.push(...page.filter((job) => job?.data.runId === runId));
      }
    }
    await Promise.all(jobs.map((job) => job.remove().catch(() => undefined)));
    return cancelled;
  }
}
