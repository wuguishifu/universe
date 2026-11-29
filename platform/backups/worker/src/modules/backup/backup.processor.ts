import { OnWorkerEvent, WorkerHost } from '@nestjs/bullmq';
import { Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import { z } from 'zod';

import { DeadLetterService } from '@libs/nest-dead-letter';
import { S3Service } from '@libs/nest-s3';
import { UniverseProcessor } from '@libs/queue';
import {
  BACKUPS_QUEUE_CONFIG,
  backupRequestSchema,
  type BackupsJob,
  type BackupsJobResult,
} from '@platform/backups-contracts';

import { EnvironmentService } from '../../config/environment';

import { BackupStore } from './backup-store';
import { ChecksumMismatchError, isPermanentS3Error } from './errors';

/**
 * Copies an object from Garage into the backup store. The copy is checked end to end by its
 * CRC64NVME, and never replaced by a later job: a complete copy of the same size is skipped.
 */
@UniverseProcessor(BACKUPS_QUEUE_CONFIG, 'backup')
export class BackupProcessor
  extends WorkerHost
  implements OnApplicationBootstrap
{
  private readonly logger = new Logger(BackupProcessor.name);
  private readonly allowedBuckets: ReadonlySet<string>;

  constructor(
    private readonly garage: S3Service,
    private readonly store: BackupStore,
    private readonly deadLetters: DeadLetterService,
    private readonly environmentService: EnvironmentService,
  ) {
    super();
    this.allowedBuckets = new Set(environmentService.environment.backupBuckets);
  }

  /** Set here rather than in the decorator, so it comes from the validated environment. */
  onApplicationBootstrap() {
    this.worker.concurrency =
      this.environmentService.environment.backupConcurrency;
  }

  @OnWorkerEvent('failed')
  onFailed(job: Job | undefined, error: Error): Promise<void> {
    return this.deadLetters.onFailed(job, error);
  }

  override async process(
    job: BackupsJob<'backup'>,
  ): Promise<BackupsJobResult<'backup'>> {
    // Jobs are checked when they're added too, but anything can write to Redis.
    const parsed = backupRequestSchema.safeParse(job.data);
    if (!parsed.success) {
      throw new UnrecoverableError(
        `Invalid backup request:\n${z.prettifyError(parsed.error)}`,
      );
    }
    const { source, destination, sizeBytes, expectedChecksumCrc64nvme } =
      parsed.data;
    const bucket = destination.bucket;
    const key = destination.key ?? source.key;
    if (!this.allowedBuckets.has(bucket)) {
      throw new UnrecoverableError(
        `Backups can't go to ${bucket}; BACKUP_BUCKETS allows ${[...this.allowedBuckets].join(', ')}`,
      );
    }

    try {
      const original = await this.garage.headObject(source);
      if (!original) {
        throw new UnrecoverableError(
          `s3://${source.bucket}/${source.key} doesn't exist`,
        );
      }
      if (sizeBytes !== undefined && original.sizeBytes !== sizeBytes) {
        throw new UnrecoverableError(
          `s3://${source.bucket}/${source.key} is ${original.sizeBytes} bytes, not ${sizeBytes}`,
        );
      }

      const existing = await this.store.head(bucket, key);
      if (
        existing?.checksumCrc64nvme &&
        existing.sizeBytes === original.sizeBytes &&
        (expectedChecksumCrc64nvme === undefined ||
          existing.checksumCrc64nvme === expectedChecksumCrc64nvme)
      ) {
        this.logger.debug(`${bucket}/${key} is already backed up`);
        return {
          bucket,
          key,
          versionId: existing.versionId,
          checksumCrc64nvme: existing.checksumCrc64nvme,
          sizeBytes: existing.sizeBytes,
          storageClass: existing.storageClass,
          skipped: true,
        };
      }
      if (existing) {
        // Versioning keeps what's there, so this only adds a version.
        this.logger.warn(
          `${bucket}/${key} holds a different object (${existing.sizeBytes} bytes, CRC64NVME ${existing.checksumCrc64nvme ?? 'none'}); adding a new version`,
        );
      }

      const object = await this.garage.getObjectStream(source);
      if (object.sizeBytes !== original.sizeBytes) {
        object.body.destroy();
        throw new Error(
          `s3://${source.bucket}/${source.key} changed while it was read`,
        );
      }
      const uploaded = await this.store.upload(
        object.body,
        {
          bucket,
          key,
          contentType: object.contentType,
          contentDisposition: object.contentDisposition,
          metadata: {
            'source-bucket': source.bucket,
            // Metadata is ASCII only, and keys aren't.
            'source-key': encodeURIComponent(source.key),
          },
        },
        object.sizeBytes,
        (uploadedBytes) =>
          this.reportProgress(job, uploadedBytes, object.sizeBytes),
        expectedChecksumCrc64nvme,
      );
      if (uploaded.sizeBytes !== original.sizeBytes) {
        throw new Error(
          `Uploaded ${uploaded.sizeBytes} bytes of s3://${source.bucket}/${source.key}, which is ${original.sizeBytes}`,
        );
      }
      this.logger.log(
        `Backed up ${source.bucket}/${source.key} to ${bucket}/${key} (${uploaded.sizeBytes} bytes, ${uploaded.storageClass})`,
      );
      return { bucket, key, ...uploaded, skipped: false };
    } catch (error) {
      if (error instanceof ChecksumMismatchError) {
        // The source isn't what the app saved: copying it again would only copy that again.
        throw new UnrecoverableError(error.message);
      }
      if (isPermanentS3Error(error)) {
        throw new UnrecoverableError(
          `${error instanceof Error ? `${error.name}: ${error.message}` : String(error)} (check the keys' permissions and BACKUP_BUCKETS)`,
        );
      }
      throw error;
    }
  }

  private reportProgress(job: Job, uploadedBytes: number, sizeBytes: number) {
    const percent =
      sizeBytes > 0 ? Math.floor((uploadedBytes / sizeBytes) * 100) : 100;
    job.updateProgress(percent).catch((error: unknown) => {
      this.logger.warn(
        `Job ${job.id}: couldn't report progress: ${String(error)}`,
      );
    });
  }
}
