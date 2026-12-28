import { Inject, Injectable } from '@nestjs/common';

import {
  CLIPPER_QUEUE_CONFIG,
  type ClipJob,
  type ClipJobState,
  type ClipperQueue,
  type Run,
  runOptionsSchema,
} from '@projects/clipper-contracts';

import { RunsStore } from '../../store/runs.store';

@Injectable()
export class RunsService {
  constructor(
    private readonly runs: RunsStore,
    @Inject(CLIPPER_QUEUE_CONFIG.analyze.queueName)
    private readonly queue: ClipperQueue<'analyze'>,
  ) {}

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
