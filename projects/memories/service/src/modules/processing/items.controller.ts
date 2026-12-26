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

type ReprocessQueue = Queue<PhotosLibraryJob<'reprocess'>>;

@UseGuards(TokenAuthGuard)
@Controller()
export class ItemsController {
  constructor(
    @Inject(PHOTOS_LIBRARY_QUEUE_CONFIG.reprocess.queueName)
    private readonly queue: ReprocessQueue,
  ) {}

  @Implement(memoriesRootRouter.items.reprocess)
  public reprocess() {
    return implement(memoriesRootRouter.items.reprocess).handler(
      async ({ input: { body } }) => {
        const { itemIds, album, kind, all, derivatives } = body;
        const job = await this.queue.add(
          PHOTOS_LIBRARY_QUEUE_CONFIG.reprocess.jobName,
          {
            selector: itemIds ? { itemIds } : { album, kind, all },
            derivatives,
          },
          // Unique per request: two in the same millisecond mustn't collapse into one job.
          { jobId: `reprocess-${Date.now()}-${randomUUID().slice(0, 8)}` },
        );
        return { reprocessId: job.id };
      },
    );
  }

  @Implement(memoriesRootRouter.items.reprocessStatus)
  public reprocessStatus() {
    return implement(memoriesRootRouter.items.reprocessStatus).handler(
      async ({
        input: {
          params: { id },
        },
        errors,
      }) => {
        const job = await this.queue.getJob(id);
        if (!job) {
          throw errors.NOT_FOUND({ message: `No reprocess ${id}` });
        }
        return jobStatus(job);
      },
    );
  }
}
