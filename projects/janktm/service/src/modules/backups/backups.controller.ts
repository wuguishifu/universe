import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import { type Queue } from 'bullmq';
import { z } from 'zod';

import { randomUUID } from 'crypto';

import { TokenAuthGuard } from '../../auth/token-auth.guard';
import {
  JANKTM_QUEUE_CONFIG,
  type JanktmJobData,
  retryBackupsSelectorSchema,
} from '../../queues/queue';
import { jobStatus } from '../common/job-status';

type RetryBackupsQueue = Queue<JanktmJobData<'retryBackups'>>;

@UseGuards(TokenAuthGuard)
@Controller('api/backups')
export class BackupsController {
  constructor(
    @Inject(JANKTM_QUEUE_CONFIG.retryBackups.queueName)
    private readonly queue: RetryBackupsQueue,
  ) {}

  /**
   * Queues backups again: `{ "failed": true }` for every item whose backup failed,
   * `{ "stuck": true }` for those still `queued` after a day (never queued, or never reported
   * back), or `{ "itemIds": [...] }` for those items whatever their backups' status (one that's
   * there already is skipped, and saved again). Runs as a job; follow it at
   * `GET /api/backups/retry/:id`.
   */
  @Post('retry')
  @HttpCode(202)
  public async retry(@Body() body: unknown) {
    const parsed = retryBackupsSelectorSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException(z.prettifyError(parsed.error));
    }
    const job = await this.queue.add(
      JANKTM_QUEUE_CONFIG.retryBackups.jobName,
      { selector: parsed.data },
      // Unique per request: two in the same millisecond mustn't collapse into one job.
      { jobId: `retry-backups-${Date.now()}-${randomUUID().slice(0, 8)}` },
    );
    return { retryId: job.id };
  }

  @Get('retry/:id')
  public async status(@Param('id') id: string) {
    const job = await this.queue.getJob(id);
    if (!job) throw new NotFoundException(`No backup retry ${id}`);
    return await jobStatus(job);
  }
}
