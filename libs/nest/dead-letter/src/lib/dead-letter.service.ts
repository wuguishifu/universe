import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { Job } from 'bullmq';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import { NotificationsClient } from '@platform/notifications-client-nest';
import { deadLetterJobs } from '@platform/postgres-queue-schema';

import {
  DEAD_LETTER_CONFIG,
  type DeadLetterConfig,
} from './dead-letter.config';
import { isFinalFailure } from './final-failure';

/** Most of an error message a notification carries. */
const NOTIFICATION_BODY_CHARS = 300;

/**
 * Keeps jobs that failed for good in Postgres (`queue.dead_letter_jobs`), and sends a notification
 * for each one if the app has `NotificationsClientModule`. Call `onFailed` from a processor's
 * `failed` worker event:
 *
 * @example
 * @OnWorkerEvent('failed')
 * onFailed(job: Job | undefined, error: Error) {
 *   return this.deadLetters.onFailed(job, error);
 * }
 */
@Injectable()
export class DeadLetterService {
  private readonly logger = new Logger(DeadLetterService.name);

  constructor(
    @Inject(UNIVERSE_DB) private readonly db: UniverseDb,
    @Inject(DEAD_LETTER_CONFIG) private readonly config: DeadLetterConfig,
    @Optional() private readonly notifications?: NotificationsClient,
  ) {}

  /**
   * Records `job` if this was its last attempt. Never throws: if Postgres is down, it logs the job
   * so it isn't lost silently, and the job stays failed in Redis until BullMQ removes it.
   */
  public async onFailed(job: Job | undefined, error: Error): Promise<void> {
    // BullMQ passes no job when it couldn't read it back, so there's nothing to keep.
    if (!job || !isFinalFailure(job, error)) return;

    let id: number;
    try {
      id = await this.record(job, error);
    } catch (recordError) {
      this.logger.error(
        `Couldn't record dead letter ${job.queueName}/${job.id} (${messageOf(recordError)}): ` +
          JSON.stringify({
            name: job.name,
            data: job.data,
            failedReason: error.message,
          }),
      );
      return;
    }
    this.logger.warn(
      `Job ${job.queueName}/${job.id} failed for good (dead letter ${id}): ${error.message}`,
    );
    await this.notify(id, job, error);
  }

  private async record(job: Job, error: Error): Promise<number> {
    const [row] = await this.db
      .insert(deadLetterJobs)
      .values({
        queuePrefix: job.prefix,
        queueName: job.queueName,
        jobName: job.name,
        jobId: job.id ?? '',
        parentKey: job.parentKey ?? null,
        data: job.data ?? null,
        opts: job.opts,
        failedReason: error.message || job.failedReason || 'unknown',
        stacktrace: job.stacktrace ?? [],
        attemptsMade: job.attemptsMade,
        source: this.config.source,
      })
      .returning({ id: deadLetterJobs.id });
    if (!row) throw new Error('The insert returned no row');
    return row.id;
  }

  private async notify(id: number, job: Job, error: Error): Promise<void> {
    if (!this.notifications) return;
    try {
      await this.notifications.send(
        {
          channel: 'general',
          title: `A ${job.queueName} job failed`,
          body: `Dead letter ${id}: ${error.message}`.slice(
            0,
            NOTIFICATION_BODY_CHARS,
          ),
          data: { deadLetterId: id, queueName: job.queueName, jobId: job.id },
          // A day, so one sent overnight is still there in the morning.
          ttlSeconds: 24 * 60 * 60,
        },
        { idempotencyKey: `dead-letter-${id}` },
      );
    } catch (notifyError) {
      this.logger.warn(
        `Couldn't send a notification for dead letter ${id}: ${messageOf(notifyError)}`,
      );
    }
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
