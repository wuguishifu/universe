import { Controller, Inject, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';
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

  @TsRestHandler(memoriesRootRouter.backups.retry)
  public retry() {
    return tsRestHandler(memoriesRootRouter.backups.retry, async ({ body }) => {
      const job = await this.queue.add(
        PHOTOS_LIBRARY_QUEUE_CONFIG.retryBackups.jobName,
        { selector: body },
        // Unique per request: two in the same millisecond mustn't collapse into one job.
        { jobId: `retry-backups-${Date.now()}-${randomUUID().slice(0, 8)}` },
      );
      return { status: 202, body: { retryId: job.id } };
    });
  }

  @TsRestHandler(memoriesRootRouter.backups.retryStatus)
  public retryStatus() {
    return tsRestHandler(
      memoriesRootRouter.backups.retryStatus,
      async ({ params: { id } }) => {
        const job = await this.queue.getJob(id);
        if (!job) {
          return { status: 404, body: { message: `No backup retry ${id}` } };
        }
        return { status: 200, body: await jobStatus(job) };
      },
    );
  }
}
