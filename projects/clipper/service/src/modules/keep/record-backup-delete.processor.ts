import { WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';

import { UniverseProcessor } from '@libs/queue';
import {
  BackupDeleteFailedError,
  BackupsClient,
} from '@platform/backups-client-nest';
import {
  CLIPPER_QUEUE_CONFIG,
  type ClipperQueueJob,
} from '@projects/clipper-contracts';

import { CutBackupsStore } from '../../store/cut-backups.store';

/** Saves that a deleted cut's backup is gone too, or that deleting it failed. */
@UniverseProcessor(CLIPPER_QUEUE_CONFIG, 'recordBackupDelete', {
  concurrency: 4,
})
export class RecordBackupDeleteProcessor extends WorkerHost {
  private readonly logger = new Logger(RecordBackupDeleteProcessor.name);

  constructor(
    private readonly client: BackupsClient,
    private readonly store: CutBackupsStore,
  ) {
    super();
  }

  override async process(
    job: ClipperQueueJob<'recordBackupDelete'>,
  ): Promise<void> {
    const { cutId, attempt } = job.data;
    try {
      await this.client.getDeleteResult(job);
      await this.store.recordDelete(cutId, attempt);
    } catch (error) {
      if (!(error instanceof BackupDeleteFailedError)) throw error;
      // backups-worker keeps it as a dead letter and sends a notification.
      this.logger.warn(
        `Deleted cut ${cutId}'s backup couldn't be deleted: ${error.message}`,
      );
      await this.store.fail(cutId, attempt, error.message);
    }
  }
}
