import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';

import { UniverseProcessor } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import { FfmpegClient, FfmpegFailedError } from '@platform/ffmpeg-client-nest';
import type { FfmpegOutputResult } from '@platform/ffmpeg-contracts';
import {
  CLIPPER_QUEUE_CONFIG,
  type ClipperQueueJob,
} from '@projects/clipper-contracts';

import { type FinishResult, PipelineStore } from '../../store/pipeline.store';
import { IndexingService, messageOf } from '../indexing/indexing.service';

import {
  cutIndex,
  embedOutputName,
  thumbnailOutputName,
} from './pipeline-requests';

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
        : {
            kind: 'cut' as const,
            cuts: Object.entries(cut.outputs).flatMap(([name, output]) => {
              const index = cutIndex(name);
              if (index === undefined) return [];
              const thumbnail = cut.outputs[thumbnailOutputName(index)];
              const embed = cut.outputs[embedOutputName(index)];
              const durationMs = output.probe?.durationMs;
              const video = videoStream(output);
              const embedVideo = embed && videoStream(embed);
              return [
                {
                  index,
                  bucket: output.bucket,
                  key: output.key,
                  sizeBytes: output.sizeBytes,
                  ...(durationMs !== undefined && {
                    durationSec: durationMs / 1000,
                  }),
                  ...(video?.width !== undefined && { width: video.width }),
                  ...(video?.height !== undefined && {
                    height: video.height,
                  }),
                  // A cut requested before cuts had thumbnails has none.
                  ...(thumbnail && {
                    thumbnail: { bucket: thumbnail.bucket, key: thumbnail.key },
                  }),
                  // A cut requested before cuts had embeds has none. One whose size probing
                  // didn't find isn't saved either, so previews play the cut, at the cut's size.
                  ...(embed &&
                    embedVideo?.width !== undefined &&
                    embedVideo.height !== undefined && {
                      embed: {
                        bucket: embed.bucket,
                        key: embed.key,
                        sizeBytes: embed.sizeBytes,
                        width: embedVideo.width,
                        height: embedVideo.height,
                      },
                    }),
                },
              ];
            }),
          };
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
    if (finished.stage === 'ready') await this.index(clipJobId);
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

function videoStream(output: FfmpegOutputResult) {
  return output.probe?.streams.find((stream) => stream.type === 'video');
}
