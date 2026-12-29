import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';

import { S3Service } from '@libs/nest-s3';
import { UniverseProcessor } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import { FfmpegClient, FfmpegFailedError } from '@platform/ffmpeg-client-nest';
import type { FfmpegResult } from '@platform/ffmpeg-contracts';
import {
  CLIPPER_QUEUE_CONFIG,
  type ClipperQueueJob,
} from '@projects/clipper-contracts';

import { OriginalsStore } from '../../store/originals.store';
import type { CutFile } from '../../store/pipeline.store';
import { DescriptionsService } from '../descriptions/descriptions.service';
import { KeepService } from '../keep/keep.service';
import { cutFilesOf } from '../pipeline/cut-files';

import { OriginalsService } from './originals.service';

/**
 * The last job of an original's cut by hand. Its ffmpeg child is set to let it run whatever
 * happened. Once every file the cut made is in S3 at the size the worker uploaded, the cut is
 * saved, its description queued, and only then the original deleted. Anything short of that fails the edit and keeps the
 * original, to try again.
 */
@UniverseProcessor(CLIPPER_QUEUE_CONFIG, 'finalizeEdit', { concurrency: 4 })
export class FinalizeEditProcessor extends WorkerHost {
  private readonly logger = new Logger(FinalizeEditProcessor.name);

  constructor(
    private readonly ffmpeg: FfmpegClient,
    private readonly store: OriginalsStore,
    private readonly originals: OriginalsService,
    private readonly descriptions: DescriptionsService,
    private readonly keep: KeepService,
    private readonly s3: S3Service,
    private readonly trackingService: TrackingService,
  ) {
    super();
  }

  override async process(job: ClipperQueueJob<'finalizeEdit'>): Promise<void> {
    const { clipJobId, attempt } = job.data;
    const edit = await this.store.editJob(clipJobId);
    if (!edit || edit.attempt !== attempt) {
      this.logger.debug(
        `Clip job ${clipJobId}: attempt ${attempt} isn't its latest; dropped`,
      );
      return;
    }
    // A retry after the cut was saved: what's left is its description, if that wasn't queued, and
    // deleting the original.
    if (edit.job.state === 'done') {
      await this.descriptions.describeNew(clipJobId);
      await this.originals.deleteOriginal(edit.clip);
      return;
    }
    if (edit.job.state !== 'queued') return;

    const checked = await this.checkCut(job);
    if ('error' in checked) {
      const failed = await this.store.failEdit(
        clipJobId,
        attempt,
        checked.error,
      );
      if (!failed) return;
      this.logger.warn(`Clip job ${clipJobId}: cut failed: ${checked.error}`);
      this.trackingService.trackEvent({
        name: 'clipper_edit-finished',
        properties: { clipJobId, attempt, state: 'failed' },
        extra: { error: checked.error, durationMs: Date.now() - job.timestamp },
      });
      return;
    }

    const finished = await this.store.finishEdit(
      clipJobId,
      attempt,
      checked.file,
    );
    if (!finished) return;
    const { cutId, created } = finished;
    this.logger.log(`Clip job ${clipJobId}: cut ${cutId} saved`);
    this.trackingService.trackEvent({
      name: 'clipper_edit-finished',
      properties: { clipJobId, attempt, state: 'done', cutId },
      extra: { durationMs: Date.now() - job.timestamp },
    });
    if (created) await this.keep.created([cutId]);
    await this.descriptions.describeNew(clipJobId);
    await this.originals.deleteOriginal(edit.clip);
  }

  /** The cut the ffmpeg job made, once each of its files is in S3; or why there isn't one. */
  private async checkCut(
    job: ClipperQueueJob<'finalizeEdit'>,
  ): Promise<{ file: CutFile } | { error: string }> {
    let result: FfmpegResult;
    try {
      result = await this.ffmpeg.getResult(job);
    } catch (error) {
      if (!(error instanceof FfmpegFailedError)) throw error;
      return { error: error.message };
    }
    const [file] = cutFilesOf(result.outputs);
    if (!file) return { error: 'The cut made no video' };
    const missing: string[] = [];
    for (const [name, output] of Object.entries(result.outputs)) {
      const head = await this.s3.headObject(output);
      if (head?.sizeBytes !== output.sizeBytes) missing.push(name);
    }
    if (missing.length > 0) {
      return {
        error: `The cut's ${missing.join(', ')} isn't in S3 as it was uploaded`,
      };
    }
    return { file };
  }
}
