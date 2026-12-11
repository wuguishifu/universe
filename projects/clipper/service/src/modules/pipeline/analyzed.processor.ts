import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { UnrecoverableError } from 'bullmq';

import { UniverseProcessor } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import {
  CLIPPER_QUEUE_CONFIG,
  type ClipperQueueJob,
} from '@projects/clipper-contracts';

import { type FinishResult, PipelineStore } from '../../store/pipeline.store';
import { messageOf } from '../indexing/indexing.service';

import { PipelineService } from './pipeline.service';

/**
 * The end of the pipeline's analysis flow. Its analyze child is set to let it run whatever
 * happened, so a clip whose proxy or analysis failed, or that had nothing worth cutting, ends here;
 * one with moments goes on to its cut, now if its original is uploaded, or from `process` once it
 * is.
 */
@UniverseProcessor(CLIPPER_QUEUE_CONFIG, 'analyzed', { concurrency: 4 })
export class AnalyzedProcessor extends WorkerHost {
  private readonly logger = new Logger(AnalyzedProcessor.name);

  constructor(
    private readonly pipelineStore: PipelineStore,
    private readonly pipelineService: PipelineService,
    private readonly trackingService: TrackingService,
  ) {
    super();
  }

  override async process(job: ClipperQueueJob<'analyzed'>): Promise<void> {
    const { clipJobId } = job.data;
    const next = await this.pipelineStore.analyzed(clipJobId);
    switch (next.kind) {
      case 'gone':
        this.logger.debug(
          `Clip job ${clipJobId}: its clip has been sent through again, or has ended`,
        );
        return;
      case 'awaiting_original':
        this.logger.log(
          `Clip job ${clipJobId}: moments found; waiting for the original`,
        );
        return;
      case 'cut':
        await this.cut(job);
        return;
      case 'end': {
        // The proxy or analysis failed (the analyze child's error says which), or it ended
        // without moments to cut: nothing found, or the run was cancelled.
        const [failure] = Object.values(
          (await job.getIgnoredChildrenFailures()) ?? {},
        );
        await this.finish(
          job,
          failure === undefined
            ? { kind: 'skipped' }
            : { kind: 'failed', error: failure },
        );
        return;
      }
    }
  }

  /**
   * Queues the cut. A retry queues it again, which is a no-op for a flow already in Redis. If it
   * can't be queued on the last attempt (or ever), the clip's time through ends failed rather than
   * looking like it's being cut forever.
   */
  private async cut(job: ClipperQueueJob<'analyzed'>): Promise<void> {
    try {
      await this.pipelineService.queueCut(job.data.clipJobId);
    } catch (error) {
      const lastAttempt =
        error instanceof UnrecoverableError ||
        job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
      if (!lastAttempt) throw error;
      await this.finish(job, {
        kind: 'failed',
        error: `Couldn't queue the cut: ${messageOf(error)}`,
      });
    }
  }

  private async finish(
    job: ClipperQueueJob<'analyzed'>,
    result: FinishResult,
  ): Promise<void> {
    const { clipJobId } = job.data;
    const finished = await this.pipelineStore.finish(clipJobId, result);
    if (finished.superseded) return;
    this.logger[finished.stage === 'failed' ? 'warn' : 'log'](
      `Clip job ${clipJobId}: ${finished.stage}${result.kind === 'failed' ? `: ${result.error}` : ''}`,
    );
    this.trackingService.trackEvent({
      name: 'clipper_pipeline-finished',
      properties: { clipJobId, stage: finished.stage, cuts: 0 },
      extra: {
        durationMs: Date.now() - job.timestamp,
        ...(result.kind === 'failed' && { error: result.error }),
      },
    });
  }
}
