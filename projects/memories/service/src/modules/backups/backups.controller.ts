import { Controller, Inject, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';
import { type Queue } from 'bullmq';

import { randomUUID } from 'crypto';

import {
  jobStatus,
  PHOTOS_LIBRARY_QUEUE_CONFIG,
  type PhotosLibraryJob,
} from '@libs/photos-library-core';
import { memoriesRootRouter } from '@projects/memories-contracts';

import { TokenAuthGuard } from '../../auth/token-auth.guard';

type RetryBackupsQueue = Queue<PhotosLibraryJob<'retryBackups'>>;

@UseGuards(TokenAuthGuard)
@Controller()
export class BackupsController {
  constructor(
    @Inject(PHOTOS_LIBRARY_QUEUE_CONFIG.retryBackups.queueName)
    private readonly queue: RetryBackupsQueue,
  ) {}

  @Implement(memoriesRootRouter.backups.retry)
  public retry() {
    return implement(memoriesRootRouter.backups.retry).handler(
      async ({ input: { body } }) => {
        const job = await this.queue.add(
          PHOTOS_LIBRARY_QUEUE_CONFIG.retryBackups.jobName,
          { selector: body },
          // Unique per request: two in the same millisecond mustn't collapse into one job.
          { jobId: `retry-backups-${Date.now()}-${randomUUID().slice(0, 8)}` },
        );
        return { retryId: job.id };
      },
    );
  }

  @Implement(memoriesRootRouter.backups.retryStatus)
  public retryStatus() {
    return implement(memoriesRootRouter.backups.retryStatus).handler(
      async ({
        input: {
          params: { id },
        },
        errors,
      }) => {
        const job = await this.queue.getJob(id);
        if (!job) {
          throw errors.NOT_FOUND({ message: `No backup retry ${id}` });
        }
        return jobStatus(job);
      },
    );
  }
}
