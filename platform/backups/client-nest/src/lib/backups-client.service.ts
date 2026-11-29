import { Injectable } from '@nestjs/common';
import type { FlowJobNode, Job } from 'bullmq';

import {
  DEFAULT_QUEUE_CONFIG,
  defineFlowService,
  FlowChildFailedError,
  type FlowChildOptions,
} from '@libs/queue';
import {
  BACKUPS_QUEUE_CONFIG,
  BACKUPS_QUEUE_PREFIX,
  type BackupsJobData,
  type BackupsJobResult,
} from '@platform/backups-contracts';

export type BackupRequest = BackupsJobData<'backup'>;
export type BackupResult = BackupsJobResult<'backup'>;

/** Options for the backup job itself (see `FlowChildOptions`). */
export type BackupJobOptions = FlowChildOptions;

/** The backup job failed after all attempts and its parent was set to run anyway. */
export class BackupFailedError extends FlowChildFailedError {
  override readonly name = 'BackupFailedError';
}

const backups = defineFlowService({
  label: 'backup',
  prefix: BACKUPS_QUEUE_PREFIX,
  queue: BACKUPS_QUEUE_CONFIG.backup,
  // 3 attempts, a minute apart and then two: AWS or the network being down.
  defaultJobOptions: DEFAULT_QUEUE_CONFIG,
  failedError: BackupFailedError,
});

/**
 * Queues backups on backups-worker (into the backup store, AWS) as children of the app's own jobs.
 * Add the flow with `FlowClient`, and read the result in the parent with `getResult`.
 *
 * @example
 * await flows.addFlow({
 *   idempotencyKey: `backup-${itemId}`,
 *   parent: { queueConfig: MY_QUEUE_CONFIG, queueKey: 'recordBackup', data: { itemId } },
 *   children: [
 *     backups.child(
 *       { source: { bucket, key }, destination: { bucket: 'my-app-backups' } },
 *       { onFailure: 'run-parent' },
 *     ),
 *   ],
 * });
 */
@Injectable()
export class BackupsClient {
  /** Builds the backup job as a flow child. A parent can have at most one backup child. */
  public child(
    request: BackupRequest,
    options?: BackupJobOptions,
  ): FlowJobNode {
    return backups.child(request, options);
  }

  /**
   * Reads the backup result from inside the parent's processor.
   *
   * @throws BackupFailedError if the job failed (only with `onFailure: 'run-parent'`).
   */
  public async getResult(parentJob: Job): Promise<BackupResult> {
    return await backups.getResult(parentJob);
  }
}
