import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';

import { UniverseProcessor } from '@libs/queue';
import {
  BackupFailedError,
  BackupsClient,
} from '@platform/backups-client-nest';

import { DeletesService } from '../deletes/deletes.service';
import { PHOTOS_LIBRARY_QUEUE_CONFIG, type PhotosLibraryJob } from '../queue';
import { BackupsStore } from '../store/backups.store';

/**
 * Saves an item's backup, or that it failed. If the item was deleted meanwhile, its original was
 * kept for the backup to read, and can go now.
 */
@UniverseProcessor(PHOTOS_LIBRARY_QUEUE_CONFIG, 'recordBackup', {
  concurrency: 8,
})
export class RecordBackupProcessor extends WorkerHost {
  private readonly logger = new Logger(RecordBackupProcessor.name);

  constructor(
    private readonly backups: BackupsClient,
    private readonly store: BackupsStore,
    private readonly deletes: DeletesService,
  ) {
    super();
  }

  override async process(job: PhotosLibraryJob<'recordBackup'>): Promise<void> {
    const { itemId } = job.data;
    let result;
    try {
      result = await this.backups.getResult(job);
    } catch (error) {
      if (!(error instanceof BackupFailedError)) throw error;
      // backups-worker keeps it as a dead letter and sends a notification; this is so it can be
      // found and retried by item.
      this.logger.warn(`Item ${itemId}'s backup failed: ${error.message}`);
      await this.store.fail(itemId, error.message);
      await this.deletes.backupOver(itemId);
      return;
    }
    const {
      bucket,
      key,
      versionId,
      checksumCrc64nvme,
      sizeBytes,
      storageClass,
    } = result;
    await this.store.record(itemId, {
      bucket,
      key,
      versionId,
      checksumCrc64nvme,
      sizeBytes,
      storageClass,
    });
    await this.deletes.backupOver(itemId);
  }
}
