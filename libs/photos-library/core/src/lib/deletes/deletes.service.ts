import { Inject, Injectable } from '@nestjs/common';
import { type Queue } from 'bullmq';

import type { S3Location } from '../common/album-types';
import {
  PHOTOS_LIBRARY_QUEUE_CONFIG,
  type PhotosLibraryJobData,
} from '../queue';
import { ProcessingStore } from '../store/processing.store';

import { deleteJobId } from './pending-deletes';

type DeleteQueue = Queue<PhotosLibraryJobData<'deleteObject'>>;

/** Jobs added per round trip to Redis. */
const JOB_CHUNK = 1000;

/**
 * Queues the deletes of objects in `pending_deletes`. The table is what says an object has to go:
 * an object whose job is lost or fails is still there, and upkeep queues it again.
 */
@Injectable()
export class DeletesService {
  constructor(
    @Inject(PHOTOS_LIBRARY_QUEUE_CONFIG.deleteObject.queueName)
    private readonly deleteQueue: DeleteQueue,
    private readonly store: ProcessingStore,
  ) {}

  /** Queues each object's delete. One already queued isn't again. */
  public async queue(objects: S3Location[]): Promise<void> {
    const jobs = objects.map(({ bucket, key }) => ({
      name: PHOTOS_LIBRARY_QUEUE_CONFIG.deleteObject.jobName,
      data: { bucket, key },
      opts: { jobId: deleteJobId({ bucket, key }) },
    }));
    for (let i = 0; i < jobs.length; i += JOB_CHUNK) {
      await this.deleteQueue.addBulk(jobs.slice(i, i + JOB_CHUNK));
    }
  }

  /** Queues the delete of an original that was kept for its deleted item's backup, now over. */
  public async backupOver(itemId: string): Promise<void> {
    await this.queue(await this.store.heldForBackup(itemId));
  }
}
