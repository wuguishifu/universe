import { WorkerHost } from '@nestjs/bullmq';

import { UniverseProcessor } from '@libs/queue';

import { PHOTOS_LIBRARY_QUEUE_CONFIG, type PhotosLibraryJob } from '../queue';
import { BackupsStore } from '../store/backups.store';

import { BackupService } from './backup.service';

/** Queues the selected items' backups again, a page at a time. */
@UniverseProcessor(PHOTOS_LIBRARY_QUEUE_CONFIG, 'retryBackups')
export class RetryBackupsProcessor extends WorkerHost {
  constructor(
    private readonly store: BackupsStore,
    private readonly backups: BackupService,
  ) {
    super();
  }

  override async process(
    job: PhotosLibraryJob<'retryBackups'>,
  ): Promise<{ queued: number }> {
    const { selector } = job.data;
    let queued = 0;
    let after: string | null = null;
    do {
      const page = await this.store.toRetry(selector, after);
      queued += await this.backups.enqueue(page.toBackup, { retryId: job.id });
      await job.updateProgress({ queued });
      after = page.next;
    } while (after);
    return { queued };
  }
}
