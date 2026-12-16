import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';

import { S3Service } from '@libs/nest-s3';
import { UniverseProcessor } from '@libs/queue';

import { PHOTOS_LIBRARY_QUEUE_CONFIG, type PhotosLibraryJob } from '../queue';
import { ProcessingStore } from '../store/processing.store';

/**
 * Deletes an object in `pending_deletes`, then takes it out. One at a time and a few a second:
 * nobody waits for these, and deleting a big batch at full speed would slow down the store for
 * everyone looking at photos.
 */
@UniverseProcessor(PHOTOS_LIBRARY_QUEUE_CONFIG, 'deleteObject', {
  concurrency: 1,
  limiter: { max: 5, duration: 1000 },
})
export class DeleteObjectProcessor extends WorkerHost {
  private readonly logger = new Logger(DeleteObjectProcessor.name);

  constructor(
    private readonly s3: S3Service,
    private readonly store: ProcessingStore,
  ) {
    super();
  }

  override async process(job: PhotosLibraryJob<'deleteObject'>): Promise<void> {
    const { bucket, key } = job.data;
    try {
      await this.s3.deleteObjects({ bucket, keys: [key] });
      await this.store.deleted([{ bucket, key }]);
    } catch (error) {
      // Logged here because failed jobs aren't kept.
      this.logger.warn(
        `Couldn't delete ${bucket}/${key}: ${error instanceof Error ? error.message : String(error)}`,
      );
      throw error;
    }
  }
}
