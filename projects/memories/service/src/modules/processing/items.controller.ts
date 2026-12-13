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

type ReprocessQueue = Queue<PhotosLibraryJob<'reprocess'>>;

@UseGuards(TokenAuthGuard)
@Controller()
export class ItemsController {
  constructor(
    @Inject(PHOTOS_LIBRARY_QUEUE_CONFIG.reprocess.queueName)
    private readonly queue: ReprocessQueue,
  ) {}

  @TsRestHandler(memoriesRootRouter.items.reprocess)
  public reprocess() {
    return tsRestHandler(
      memoriesRootRouter.items.reprocess,
      async ({ body }) => {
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
        return { status: 202, body: { reprocessId: job.id } };
      },
    );
  }

  @TsRestHandler(memoriesRootRouter.items.reprocessStatus)
  public reprocessStatus() {
    return tsRestHandler(
      memoriesRootRouter.items.reprocessStatus,
      async ({ params: { id } }) => {
        const job = await this.queue.getJob(id);
        if (!job) {
          return { status: 404, body: { message: `No reprocess ${id}` } };
        }
        return { status: 200, body: await jobStatus(job) };
      },
    );
  }
}
