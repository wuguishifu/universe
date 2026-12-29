import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';

import { UniverseProcessor } from '@libs/queue';
import {
  BackupFailedError,
  BackupsClient,
} from '@platform/backups-client-nest';
import {
  CLIPPER_QUEUE_CONFIG,
  type ClipperQueueJob,
} from '@projects/clipper-contracts';

import { CutBackupsStore } from '../../store/cut-backups.store';

import { CutBackupsService } from './cut-backups.service';

/**
 * Saves a cut's backup, or that it failed. If the cut was deleted meanwhile, its backup can go now.
 */
@UniverseProcessor(CLIPPER_QUEUE_CONFIG, 'recordCutBackup', { concurrency: 4 })
export class RecordCutBackupProcessor extends WorkerHost {
  private readonly logger = new Logger(RecordCutBackupProcessor.name);

  constructor(
    private readonly client: BackupsClient,
    private readonly store: CutBackupsStore,
    private readonly backups: CutBackupsService,
  ) {
    super();
  }

  override async process(
    job: ClipperQueueJob<'recordCutBackup'>,
  ): Promise<void> {
    const { cutId, attempt } = job.data;
    try {
      const { bucket, key, sizeBytes, checksumCrc64nvme, storageClass } =
        await this.client.getResult(job);
      await this.store.record(cutId, {
        bucket,
        key,
        sizeBytes,
        checksumCrc64nvme,
        storageClass,
      });
    } catch (error) {
      if (!(error instanceof BackupFailedError)) throw error;
      // backups-worker keeps it as a dead letter and sends a notification.
      this.logger.warn(`Cut ${cutId}'s backup failed: ${error.message}`);
      await this.store.fail(cutId, attempt, error.message);
    }
    // Nothing to delete unless its cut is gone.
    await this.backups.deleteBackup(cutId);
  }
}
