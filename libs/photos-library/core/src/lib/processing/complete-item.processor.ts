import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';

import { S3Service } from '@libs/nest-s3';
import { DERIVATIVE_KINDS } from '@libs/photos-library-contracts';
import { UniverseProcessor } from '@libs/queue';
import { TrackingService } from '@platform/analytics-client-nest';
import { FfmpegClient, FfmpegFailedError } from '@platform/ffmpeg-client-nest';

import { AlbumEvents } from '../common/album-events.service';
import { withoutUndefined } from '../common/without-undefined';
import { InjectPhotosLibraryConfig, type PhotosLibraryConfig } from '../config';
import { toDelete } from '../media/ffmpeg-requests';
import { PHOTOS_LIBRARY_QUEUE_CONFIG, type PhotosLibraryJob } from '../queue';
import {
  type MadeDerivative,
  ProcessingStore,
} from '../store/processing.store';

/** Saves an item's ffmpeg results, and deletes whatever they replaced. */
@UniverseProcessor(PHOTOS_LIBRARY_QUEUE_CONFIG, 'complete', { concurrency: 8 })
export class CompleteItemProcessor extends WorkerHost {
  private readonly logger = new Logger(CompleteItemProcessor.name);

  constructor(
    private readonly ffmpeg: FfmpegClient,
    private readonly store: ProcessingStore,
    private readonly events: AlbumEvents,
    private readonly s3: S3Service,
    private readonly tracking: TrackingService,
    @InjectPhotosLibraryConfig() private readonly config: PhotosLibraryConfig,
  ) {
    super();
  }

  override async process(job: PhotosLibraryJob<'complete'>): Promise<void> {
    const { itemId, token, outputs } = job.data;
    let result;
    try {
      result = await this.ffmpeg.getResult(job);
    } catch (error) {
      if (!(error instanceof FfmpegFailedError)) throw error;
      this.logger.warn(`Item ${itemId} failed: ${error.message}`);
      const failed = await this.store.failItem(itemId, token, error.message);
      if (failed.applied) this.events.uploadsChanged(failed.uploadedBy);
      return;
    }

    const derivatives: Partial<
      Record<(typeof DERIVATIVE_KINDS)[number], MadeDerivative>
    > = {};
    for (const kind of DERIVATIVE_KINDS) {
      if (!outputs[kind]) continue;
      const output = result.outputs[kind];
      if (!output)
        throw new Error(`ffmpeg result for item ${itemId} has no ${kind}`);
      const video = output.probe?.streams.find(
        (stream) => stream.type === 'video',
      );
      const moves = kind === 'hover' || kind === 'preview';
      derivatives[kind] = withoutUndefined({
        bucket: output.bucket,
        key: output.key,
        contentType: output.contentType,
        sizeBytes: output.sizeBytes,
        width: video?.width,
        height: video?.height,
        durationMs: moves ? output.probe?.durationMs : undefined,
      });
    }

    // Saving is idempotent, and so is the clean-up: a retry (say a delete below failed) is told
    // what's in use, and deletes only its own outputs that aren't. What saving replaced is also in
    // pending_deletes, which upkeep deletes later if it isn't deleted here.
    const completion = await this.store.completeItem(
      itemId,
      token,
      derivatives,
    );
    if (!completion.applied) {
      this.logger.debug(`Item ${itemId}'s job ${token} is stale or done`);
    } else if (completion.item) {
      const { item, albumIds } = completion;
      for (const albumId of albumIds) {
        this.events.albumChanged(albumId);
        if (completion.listed) this.events.albumsChanged(albumId);
      }
      if (completion.listed) this.events.uploadsChanged(item.uploadedBy);
      // Only for results that were saved, so a retry doesn't count an item twice.
      this.tracking.trackEvent({
        name: 'album_item-processed',
        properties: { itemId, kind: item.kind },
        extra: {
          albumIds,
          derivatives: Object.keys(derivatives),
          originalSizeBytes: item.originalSizeBytes,
          motionSizeBytes: item.motionSizeBytes,
          mediaDurationMs: item.durationMs,
          ...result.analytics,
        },
      });
    }
    const bucket = this.config.buckets.derived;
    const doomed = toDelete(
      Object.values(derivatives),
      {
        applied: completion.applied,
        inUse: completion.inUse,
        garbage: completion.replaced,
      },
      bucket,
    );
    if (doomed.length > 0) {
      await this.s3.deleteObjects({
        bucket,
        keys: doomed.map((object) => object.key),
      });
    }
    await this.store.deleted(
      completion.replaced.filter((object) => object.bucket === bucket),
    );
  }
}
