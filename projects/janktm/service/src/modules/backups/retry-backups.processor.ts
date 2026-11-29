import { WorkerHost } from '@nestjs/bullmq';
import type { FunctionReturnType } from 'convex/server';

import { UniverseProcessor } from '@libs/queue';
import { api } from '@platform/convex-contracts';

import { JANKTM_QUEUE_CONFIG, type JanktmJob } from '../../queues/queue';
import { ConvexService } from '../common/convex.service';

import { BackupService } from './backup.service';

type RetryPage = FunctionReturnType<typeof api.album.backups.toRetryBackups>;

/** Items read per Convex call. */
const PAGE_SIZE = 100;

/** Queues the selected items' backups again, a page at a time. */
@UniverseProcessor(JANKTM_QUEUE_CONFIG, 'retryBackups')
export class RetryBackupsProcessor extends WorkerHost {
  constructor(
    private readonly convex: ConvexService,
    private readonly backups: BackupService,
  ) {
    super();
  }

  override async process(
    job: JanktmJob<'retryBackups'>,
  ): Promise<{ queued: number }> {
    const { selector } = job.data;
    let queued = 0;
    let cursor: string | null = null;
    for (;;) {
      const page: RetryPage = await this.convex.query(
        api.album.backups.toRetryBackups,
        { selector, paginationOpts: { numItems: PAGE_SIZE, cursor } },
      );
      queued += await this.backups.enqueue(page.toBackup, { retryId: job.id });
      await job.updateProgress({ queued });
      if (page.isDone) break;
      cursor = page.continueCursor;
    }
    return { queued };
  }
}
