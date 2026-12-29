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
import { DescriptionsService } from '../descriptions/descriptions.service';
import { KeepService } from '../keep/keep.service';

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
    private readonly descriptions: DescriptionsService,
    private readonly keep: KeepService,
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
    if (finished.stage === null) {
      this.logger.debug(
        `Clip job ${clipJobId}: not one its clip went through the pipeline with`,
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
    await this.keep.created(finished.cutIds);
    if (finished.stage === 'ready') {
      await this.descriptions.describeNew(clipJobId);
    }
  }
}
