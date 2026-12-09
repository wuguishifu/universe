import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';

import { UniverseProcessor } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import { FfmpegClient, FfmpegFailedError } from '@platform/ffmpeg-client-nest';
import {
  CLIPPER_QUEUE_CONFIG,
  type ClipperQueueJob,
} from '@projects/clipper-contracts';

import { type FinishResult, PipelineStore } from '../../store/pipeline.store';
import { SettingsStore } from '../../store/settings.store';
import { IndexingService, messageOf } from '../indexing/indexing.service';

import { cutFilesOf } from './cut-files';

/**
 * The pipeline's last job. Its cut child is set to let it run whatever happened, so the clip's
 * stage always ends final: ready with its cuts, nothing found, cancelled, or failed.
 */
@UniverseProcessor(CLIPPER_QUEUE_CONFIG, 'finalize', { concurrency: 4 })
export class FinalizeClipProcessor extends WorkerHost {
  private readonly logger = new Logger(FinalizeClipProcessor.name);

  constructor(
    private readonly ffmpeg: FfmpegClient,
    private readonly pipelineStore: PipelineStore,
    private readonly indexing: IndexingService,
    private readonly settings: SettingsStore,
    private readonly trackingService: TrackingService,
  ) {
    super();
  }

  override async process(job: ClipperQueueJob<'finalize'>): Promise<void> {
    const { clipJobId } = job.data;
    let result: FinishResult;
    try {
      const cut = await this.ffmpeg.getResult(job);
      result = cut.skipped
        ? { kind: 'skipped' as const }
        : { kind: 'cut' as const, cuts: cutFilesOf(cut.outputs) };
    } catch (error) {
      // The cut failed, or before it the analysis or the proxy did: the error says which.
      if (!(error instanceof FfmpegFailedError)) throw error;
      result = { kind: 'failed' as const, error: error.message };
    }

    const finished = await this.pipelineStore.finish(clipJobId, result);
    if (finished.superseded) {
      this.logger.debug(
        `Clip job ${clipJobId}: its clip has been sent through again since`,
      );
      return;
    }
    const cuts = result.kind === 'cut' ? result.cuts.length : 0;
    this.logger[finished.stage === 'failed' ? 'warn' : 'log'](
      `Clip job ${clipJobId}: ${finished.stage}${
        result.kind === 'cut' ? ` (${cuts} cut${cuts === 1 ? '' : 's'})` : ''
      }${result.kind === 'failed' ? `: ${result.error}` : ''}`,
    );
    this.trackingService.trackEvent({
      name: 'clipper_pipeline-finished',
      properties: { clipJobId, stage: finished.stage, cuts },
      extra: {
        durationMs: Date.now() - job.timestamp,
        ...(result.kind === 'failed' && { error: result.error }),
      },
    });
    if (finished.stage !== 'ready' || finished.userId === null) return;
    // Owners who turned indexing off keep what's already indexed, and their new cuts aren't.
    if (!(await this.settings.get(finished.userId)).indexing) {
      this.logger.debug(`Clip job ${clipJobId}: its owner has indexing off`);
      return;
    }
    await this.index(clipJobId);
  }

  /**
   * Queues the new cuts' indexing for search. They're already viewable and shareable, so this
   * never fails the job: a cut it couldn't queue is left for `index-cuts`. A retried finalize
   * queues only what isn't queued yet.
   */
  private async index(clipJobId: string): Promise<void> {
    let error: string | undefined;
    try {
      const { failed } = await this.indexing.indexClipJob(clipJobId);
      if (failed > 0) error = `${failed} cut(s) couldn't be queued`;
    } catch (caught) {
      error = messageOf(caught);
    }
    if (error === undefined) return;
    this.logger.error(
      `Clip job ${clipJobId}: couldn't queue its cuts' indexing: ${error}`,
    );
    this.trackingService.trackEvent({
      name: 'clipper_index-enqueue-failed',
      properties: { clipJobId },
      extra: { error },
    });
  }
}
