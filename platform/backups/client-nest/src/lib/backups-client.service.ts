import { Injectable } from '@nestjs/common';
import type { FlowJobNode, Job } from 'bullmq';

import {
  DEFAULT_QUEUE_CONFIG,
  defineFlowService,
  FlowChildFailedError,
  type FlowChildOptions,
  type PipeStep,
} from '@libs/queue';
import {
  BACKUPS_QUEUE_CONFIG,
  BACKUPS_QUEUE_PREFIX,
  type BackupsJobData,
  type BackupsJobResult,
} from '@platform/backups-contracts';

export type BackupRequest = BackupsJobData<'backup'>;
export type BackupResult = BackupsJobResult<'backup'>;
export type BackupDeleteRequest = BackupsJobData<'delete'>;
export type BackupDeleteResult = BackupsJobResult<'delete'>;

/** Options for the backup or delete job itself (see `FlowChildOptions`). */
export type BackupJobOptions = FlowChildOptions;

/** The backup job failed after all attempts and its parent was set to run anyway. */
export class BackupFailedError extends FlowChildFailedError {
  override readonly name = 'BackupFailedError';
}

/** The delete job failed after all attempts and its parent was set to run anyway. */
export class BackupDeleteFailedError extends FlowChildFailedError {
  override readonly name = 'BackupDeleteFailedError';
}

const backups = defineFlowService({
  label: 'backup',
  prefix: BACKUPS_QUEUE_PREFIX,
  queue: BACKUPS_QUEUE_CONFIG.backup,
  // 3 attempts, a minute apart and then two: AWS or the network being down.
  defaultJobOptions: DEFAULT_QUEUE_CONFIG,
  failedError: BackupFailedError,
});

const deletes = defineFlowService({
  label: 'backup delete',
  prefix: BACKUPS_QUEUE_PREFIX,
  queue: BACKUPS_QUEUE_CONFIG.delete,
  defaultJobOptions: DEFAULT_QUEUE_CONFIG,
  failedError: BackupDeleteFailedError,
});

/**
 * Queues backups on backups-worker (into the backup store, AWS), and deletes of them, as children of
 * the app's own jobs. Add the flow with `FlowClient`, and read the result in the parent with `getResult`.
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

  /** Builds the backup job as a step of a pipe (`FlowClient.addPipe`). */
  public step(
    request: BackupRequest,
    options?: Omit<BackupJobOptions, 'children'>,
  ): PipeStep<unknown, BackupResult> {
    return backups.step(request, options);
  }

  /**
   * Reads the backup result from inside the parent's processor.
   *
   * @throws BackupFailedError if the job failed (only with `onFailure: 'run-parent'`).
   */
  public async getResult(parentJob: Job): Promise<BackupResult> {
    return await backups.getResult(parentJob);
  }

  /**
   * Builds a job that deletes a backup for good, as a flow child. The worker only does it in the
   * buckets it allows deletes in. Queue it once the object's backup is over: a backup still queued
   * or running would leave its copy behind. A parent can have at most one delete child.
   */
  public deleteChild(
    request: BackupDeleteRequest,
    options?: BackupJobOptions,
  ): FlowJobNode {
    return deletes.child(request, options);
  }

  /** The same as a step of a pipe (`FlowClient.addPipe`). */
  public deleteStep(
    request: BackupDeleteRequest,
    options?: Omit<BackupJobOptions, 'children'>,
  ): PipeStep<unknown, BackupDeleteResult> {
    return deletes.step(request, options);
  }

  /**
   * Reads the delete's result from inside the parent's processor.
   *
   * @throws BackupDeleteFailedError if the job failed (only with `onFailure: 'run-parent'`).
   */
  public async getDeleteResult(parentJob: Job): Promise<BackupDeleteResult> {
    return await deletes.getResult(parentJob);
  }
}
