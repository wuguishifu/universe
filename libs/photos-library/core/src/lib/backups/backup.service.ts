import { Injectable } from '@nestjs/common';

import { FlowClient } from '@libs/queue';
import { BackupsClient } from '@platform/backups-client-nest';

import type { BackupInput } from '../common/album-types';
import { InjectPhotosLibraryConfig, type PhotosLibraryConfig } from '../config';
import {
  PHOTOS_LIBRARY_JOB_OPTIONS,
  PHOTOS_LIBRARY_QUEUE_CONFIG,
} from '../queue';

/** Flows added per round trip to Redis. */
const FLOW_CHUNK = 200;

/**
 * Queues items' backups: a backup job on backups-worker, then a `recordBackup` job here that saves
 * the result.
 */
@Injectable()
export class BackupService {
  constructor(
    private readonly flows: FlowClient,
    private readonly backups: BackupsClient,
    @InjectPhotosLibraryConfig() private readonly config: PhotosLibraryConfig,
  ) {}

  /**
   * Queues each item's backup, at the original's own key in the backup bucket. Returns how many were
   * queued.
   *
   * An item's flow is `backup-<itemId>`, so queueing it again (a promote retrying) is a no-op while
   * its jobs are in Redis. A retry passes its own job's ID as `retryId` to get new flow IDs: the
   * failed job it's retrying is kept for a while, and would make it a no-op too. The ID stays the
   * same if the retry job itself is retried, so items it already queued aren't queued twice.
   */
  public async enqueue(
    items: BackupInput[],
    { retryId }: { retryId?: string } = {},
  ): Promise<number> {
    const albumBackupBucket = this.config.buckets.backup;
    const suffix = retryId ? `-${retryId}` : '';
    const flows = items.map(({ itemId, original, checksumCrc64nvme }) => ({
      idempotencyKey: `backup-${itemId}${suffix}`,
      parent: {
        queueConfig: PHOTOS_LIBRARY_QUEUE_CONFIG,
        queueKey: 'recordBackup' as const,
        data: { itemId },
        opts: PHOTOS_LIBRARY_JOB_OPTIONS.recordBackup,
      },
      children: [
        // The parent runs either way, so it can record a failure.
        this.backups.child(
          {
            source: { bucket: original.bucket, key: original.key },
            destination: { bucket: albumBackupBucket },
            sizeBytes: original.sizeBytes,
            expectedChecksumCrc64nvme: checksumCrc64nvme,
          },
          { onFailure: 'run-parent' },
        ),
      ],
    }));
    for (let i = 0; i < flows.length; i += FLOW_CHUNK) {
      await this.flows.addFlows(flows.slice(i, i + FLOW_CHUNK));
    }
    return flows.length;
  }
}
