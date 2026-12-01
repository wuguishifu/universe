import { Controller, Inject, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';
import { type Queue } from 'bullmq';

import { randomUUID } from 'crypto';

import { janktmRootRouter } from '@projects/janktm-contracts';

import { TokenAuthGuard } from '../../auth/token-auth.guard';
import { JANKTM_QUEUE_CONFIG, type JanktmJob } from '../../queues/queue';
import { jobStatus } from '../common/job-status';

type RetryBackupsQueue = Queue<JanktmJob<'retryBackups'>>;

@UseGuards(TokenAuthGuard)
@Controller()
export class BackupsController {
  constructor(
    @Inject(JANKTM_QUEUE_CONFIG.retryBackups.queueName)
    private readonly queue: RetryBackupsQueue,
  ) {}

  @TsRestHandler(janktmRootRouter.backups.retry)
  public retry() {
    return tsRestHandler(janktmRootRouter.backups.retry, async ({ body }) => {
      const job = await this.queue.add(
        JANKTM_QUEUE_CONFIG.retryBackups.jobName,
        { selector: body },
        // Unique per request: two in the same millisecond mustn't collapse into one job.
        { jobId: `retry-backups-${Date.now()}-${randomUUID().slice(0, 8)}` },
      );
      return { status: 202, body: { retryId: job.id } };
    });
  }

  @TsRestHandler(janktmRootRouter.backups.retryStatus)
  public retryStatus() {
    return tsRestHandler(
      janktmRootRouter.backups.retryStatus,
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
