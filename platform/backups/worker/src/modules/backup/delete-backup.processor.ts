import { OnWorkerEvent, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import { z } from 'zod';

import { DeadLetterService } from '@libs/nest-dead-letter';
import { UniverseProcessor } from '@libs/queue';
import {
  backupDeleteRequestSchema,
  BACKUPS_QUEUE_CONFIG,
  type BackupsJob,
  type BackupsJobResult,
} from '@platform/backups-contracts';

import { EnvironmentService } from '../../config/environment';

import { BackupStore } from './backup-store';
import { isPermanentS3Error, NotDeletedError } from './errors';

/**
 * Deletes a copy from the backup store, for apps whose backups go when what they're of does. Only
 * in the buckets that allow it, so no job can touch the backups that are kept forever.
 */
@UniverseProcessor(BACKUPS_QUEUE_CONFIG, 'delete', { concurrency: 4 })
export class DeleteBackupProcessor extends WorkerHost {
  private readonly logger = new Logger(DeleteBackupProcessor.name);
  private readonly allowedBuckets: ReadonlySet<string>;

  constructor(
    private readonly store: BackupStore,
    private readonly deadLetters: DeadLetterService,
    environmentService: EnvironmentService,
  ) {
    super();
    this.allowedBuckets = new Set(
      environmentService.environment.backupDeleteBuckets,
    );
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): Promise<void> {
    return this.deadLetters.onFailed(job, error);
  }

  override async process(
    job: BackupsJob<'delete'>,
  ): Promise<BackupsJobResult<'delete'>> {
    // Jobs are checked when they're added too, but anything can write to Redis.
    const parsed = backupDeleteRequestSchema.safeParse(job.data);
    if (!parsed.success) {
      throw new UnrecoverableError(
        `Invalid backup delete request:\n${z.prettifyError(parsed.error)}`,
      );
    }
    const { bucket, key } = parsed.data;
    if (!this.allowedBuckets.has(bucket)) {
      throw new UnrecoverableError(
        `Backups can't be deleted from ${bucket}; BACKUP_DELETE_BUCKETS allows ${[...this.allowedBuckets].join(', ') || 'none'}`,
      );
    }

    try {
      await this.store.delete(bucket, key);
    } catch (error) {
      if (error instanceof NotDeletedError) {
        throw new UnrecoverableError(error.message);
      }
      if (isPermanentS3Error(error)) {
        throw new UnrecoverableError(
          `${error instanceof Error ? `${error.name}: ${error.message}` : String(error)} (check the keys' permissions and BACKUP_DELETE_BUCKETS)`,
        );
      }
      throw error;
    }
    this.logger.log(`Deleted ${bucket}/${key}`);
    return { bucket, key };
  }
}
