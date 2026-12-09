import { WorkerHost } from '@nestjs/bullmq';
import { Logger, OnModuleDestroy } from '@nestjs/common';
import { DelayedError, UnrecoverableError } from 'bullmq';

import { UniverseProcessor } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import {
  FfmpegClient,
  FfmpegFailedError,
  type FfmpegRequestOrSkip,
} from '@platform/ffmpeg-client-nest';
import {
  CLIPPER_QUEUE_CONFIG,
  type ClipperQueueJob,
  createCutEmbedS3Key,
  createCutS3Key,
  createCutThumbnailS3Key,
  NO_USAGE,
  runOptionsSchema,
  type Segment,
} from '@projects/clipper-contracts';

import { EnvironmentService } from '../../config/environment';
import {
  ClipJobsStore,
  type Ended,
  type Started as StartResult,
} from '../../store/clip-jobs.store';
import { PipelineStore } from '../../store/pipeline.store';
import type { RunSummary } from '../../store/shared';
import { cutRequest } from '../pipeline/pipeline-requests';

import { AnalysisError, AnalysisService } from './analysis.service';

/**
 * Clips analyzed at once. Each is mostly waiting on Gemini (10-30s), so this sets the pace: about
 * 15-30 requests a minute, far under Gemini's rate limits, while keeping the backlog moving.
 */
const CONCURRENCY = 6;
/** Once the daily cap lifts, waiting clip jobs start over this long rather than all at once. */
const CAP_RESUME_SPREAD_MS = 10 * 60 * 1000;

type Started = Extract<StartResult, { status: 'proceed' }>;

@UniverseProcessor(CLIPPER_QUEUE_CONFIG, 'analyze', {
  concurrency: CONCURRENCY,
})
export class AnalyzeClipProcessor
  extends WorkerHost
  implements OnModuleDestroy
{
  private readonly logger = new Logger(AnalyzeClipProcessor.name);
  private readonly abortController = new AbortController();
  /** The last day the spend cap was reported, so each process reports it once a day. */
  private capReportedDay?: string;

  constructor(
    private readonly clipJobs: ClipJobsStore,
    private readonly pipelineStore: PipelineStore,
    private readonly analysisService: AnalysisService,
    private readonly environmentService: EnvironmentService,
    private readonly trackingService: TrackingService,
    private readonly ffmpeg: FfmpegClient,
  ) {
    super();
  }

  onModuleDestroy() {
    this.abortController.abort(new Error('clipper-service is shutting down'));
  }

  /**
   * In the pipeline (`job.data.pipeline`), the proxy is made by this job's ffmpeg child first, and
   * what it returns is the ffmpeg request that cuts the moments out, or a skip. In an auto detect
   * (`job.data.detect`) the proxy is made first too, but nothing is cut: the moments it saves are
   * the editor's hints.
   */
  override async process(
    job: ClipperQueueJob<'analyze'>,
    token?: string,
  ): Promise<FfmpegRequestOrSkip | undefined> {
    const { clipJobId, runId, pipeline, detect } = job.data;
    if (pipeline || detect) await this.checkProxy(job);
    const dailySpendLimitUsd =
      this.environmentService.environment.clipperDailySpendLimitUsd;
    const start = await this.clipJobs.start(clipJobId, dailySpendLimitUsd);
    if (start.status === 'skip') {
      this.logger.debug(`Skipping clip job ${clipJobId}: ${start.reason}`);
      return pipeline
        ? await this.cutFromSaved(clipJobId, runId, start.reason)
        : undefined;
    }
    if (start.status === 'over_cap') {
      this.reportSpendCap(start.spentUsd, dailySpendLimitUsd);
      // Doesn't use up an attempt.
      await job.moveToDelayed(
        start.resumeAt + Math.random() * CAP_RESUME_SPREAD_MS,
        token,
      );
      throw new DelayedError();
    }

    const startedAt = Date.now();
    // Checked when the run was created; this catches a model since dropped from MODEL_PRICING.
    const options = runOptionsSchema.safeParse(start.options);
    let analysis;
    try {
      if (!options.success) {
        throw new AnalysisError(
          `The run's options are no longer valid: ${options.error.message}`,
          false,
          NO_USAGE,
          0,
        );
      }
      analysis = await this.analysisService.analyze({
        clip: start.clip,
        options: options.data,
        signal: this.abortController.signal,
      });
    } catch (error) {
      const unrecoverable = error instanceof AnalysisError && !error.retryable;
      await this.recordFailure(job, start, error, unrecoverable);
      if (unrecoverable) throw new UnrecoverableError(error.message);
      throw error;
    }
    const latencyMs = Date.now() - startedAt;

    const { outcome, usage, costUsd } = analysis;
    // If this throws, the attempt fails and BullMQ retries it; after the last, failStuck cleans up.
    const { runFinished, run } = await this.clipJobs.complete({
      clipJobId: start.clipJobId,
      attempt: start.attempt,
      outcome,
      usage,
      costUsd,
      latencyMs,
    });

    const segments = outcome.status === 'found' ? outcome.segments : [];
    this.logger.log(
      `Clip job ${clipJobId} (${start.clip.game ?? 'unknown game'}): ${
        segments.length
          ? segments
              .map((s) => `${s.startSec}-${s.endSec}s "${s.title}"`)
              .join(', ')
          : 'nothing found'
      } for $${costUsd.toFixed(4)} in ${(latencyMs / 1000).toFixed(1)}s`,
    );
    this.trackingService.trackEvent({
      name: 'clipper_job-completed',
      properties: {
        runId,
        clipJobId,
        ...optionLabels(start.options),
        outcome: outcome.status,
        segments: segments.length,
        game: start.clip.game ?? null,
      },
      extra: {
        options: options.data,
        promptVersion: start.promptVersion,
        attempt: start.attempt,
        usage,
        costUsd,
        latencyMs,
        calls: analysis.calls,
        mediaBytes: analysis.mediaBytes,
        mediaDurationSec: analysis.mediaDurationSec,
        clipDurationSec: start.clip.durationSec,
        topConfidence: Math.max(0, ...segments.map((s) => s.confidence)),
      },
    });
    if (runFinished && run) this.reportRunFinished(run);

    if (!pipeline) return undefined;
    return outcome.status === 'found'
      ? this.cut(start.clip, runId, outcome.segments)
      : { skip: true, reason: outcome.reason };
  }

  /** A proxy that couldn't be made fails the clip job; the pipeline's finalize job records it. */
  private async checkProxy(job: ClipperQueueJob<'analyze'>) {
    try {
      await this.ffmpeg.getResult(job);
    } catch (error) {
      if (!(error instanceof FfmpegFailedError)) throw error;
      throw new UnrecoverableError(`Couldn't make the proxy: ${error.message}`);
    }
  }

  /**
   * For a retry whose clip job was already done (the attempt that did it was lost before it
   * returned), the cut from the saved outcome.
   */
  private async cutFromSaved(
    clipJobId: string,
    runId: string,
    reason: string,
  ): Promise<FfmpegRequestOrSkip> {
    const saved = await this.pipelineStore.saved(clipJobId);
    if (saved?.state === 'done' && saved.segments.length > 0) {
      return this.cut(saved.clip, runId, saved.segments);
    }
    return { skip: true, reason };
  }

  private cut(
    clip: {
      clipId: string;
      durationSec: number;
      raw?: { bucket: string; key: string };
    },
    runId: string,
    segments: Segment[],
  ): FfmpegRequestOrSkip {
    const { raw } = clip;
    if (!raw) {
      throw new UnrecoverableError(
        `Clip ${clip.clipId} has no uploaded original to cut`,
      );
    }
    return cutRequest({
      raw: { bucket: raw.bucket, key: raw.key },
      durationSec: clip.durationSec,
      segments,
      output: (index) => ({
        video: {
          bucket: raw.bucket,
          key: createCutS3Key(clip.clipId, runId, index),
        },
        thumbnail: {
          bucket: raw.bucket,
          key: createCutThumbnailS3Key(clip.clipId, runId, index),
        },
        embed: {
          bucket: raw.bucket,
          key: createCutEmbedS3Key(clip.clipId, runId, index),
        },
      }),
    });
  }

  private async recordFailure(
    job: ClipperQueueJob<'analyze'>,
    start: Started,
    error: unknown,
    unrecoverable: boolean,
  ) {
    const attempts = job.opts.attempts ?? 1;
    // attemptsMade counts the attempts before this one.
    const willRetry = !unrecoverable && job.attemptsMade + 1 < attempts;
    const message = describeError(error);
    const { usage, costUsd } =
      error instanceof AnalysisError ? error : { usage: NO_USAGE, costUsd: 0 };

    this.logger[willRetry ? 'warn' : 'error'](
      `Clip job ${job.data.clipJobId}: attempt ${job.attemptsMade + 1}/${attempts} failed: ${message}${willRetry ? ' (will retry)' : ' (giving up)'}`,
    );
    let ended: Ended = { runFinished: false, run: null };
    try {
      ended = await this.clipJobs.fail({
        clipJobId: start.clipJobId,
        attempt: start.attempt,
        error: message,
        willRetry,
        usage,
        costUsd,
      });
    } catch (saveError) {
      // The attempt still fails. If it retries, starting it again puts it right; if not, the
      // stuck clip job sweep fails it once it's been processing too long.
      this.logger.error(
        `Couldn't record clip job ${job.data.clipJobId}'s failure: ${describeError(saveError)}`,
      );
    }
    this.trackingService.trackEvent({
      name: 'clipper_job-failed',
      properties: {
        runId: job.data.runId,
        clipJobId: job.data.clipJobId,
        ...optionLabels(start.options),
        final: !willRetry,
      },
      extra: {
        attempt: job.attemptsMade + 1,
        error: message,
        usage,
        costUsd,
      },
    });
    if (ended.runFinished && ended.run) this.reportRunFinished(ended.run);
  }

  private reportRunFinished({
    run,
    counts,
    found,
    spendUsd,
    finishedAt,
  }: RunSummary) {
    this.logger.log(
      `Run ${run.id}${run.label ? ` (${run.label})` : ''} finished: ${found}/${counts.done} found something, ${counts.failed} failed, $${spendUsd.toFixed(2)}`,
    );
    this.trackingService.trackEvent({
      name: 'clipper_run-finished',
      properties: {
        runId: run.id,
        source: run.source,
        ...optionLabels(run.options),
      },
      extra: {
        label: run.label,
        counts,
        found,
        spendUsd,
        durationMs:
          (finishedAt?.getTime() ?? Date.now()) - run.createdAt.getTime(),
        promptVersion: run.promptVersion,
      },
    });
  }

  private reportSpendCap(spentUsd: number, limitUsd: number) {
    const day = new Date().toISOString().slice(0, 10);
    if (this.capReportedDay === day) return;
    this.capReportedDay = day;
    this.logger.warn(
      `Spent $${spentUsd.toFixed(2)} of today's $${limitUsd} limit; clip jobs wait until tomorrow (UTC)`,
    );
    this.trackingService.trackEvent({
      name: 'clipper_spend_cap-hit',
      properties: { day },
      extra: { spentUsd, limitUsd },
    });
  }
}

/** A run's model and media, for analytics, from its options as stored (which may no longer parse). */
function optionLabels(options: Record<string, unknown>): {
  model: string;
  media: string;
} {
  return { model: String(options['model']), media: String(options['media']) };
}

/** Network errors (e.g. S3 refusing connections) can be AggregateErrors with no message of their own. */
function describeError(error: unknown): string {
  if (error instanceof AggregateError && error.errors.length > 0) {
    return error.errors.map(describeError).join('; ');
  }
  if (error instanceof Error) return error.message || error.name;
  return String(error);
}
