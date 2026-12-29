import { Injectable, Logger } from '@nestjs/common';

import { FlowClient, pipeEnd } from '@libs/queue';
import { BackupsClient } from '@platform/backups-client-nest';
import {
  CLIPPER_JOB_OPTIONS,
  CLIPPER_QUEUE_CONFIG,
} from '@projects/clipper-contracts';

import { EnvironmentService } from '../../config/environment';
import { CutBackupsStore } from '../../store/cut-backups.store';
import { messageOf } from '../common/message-of';

/**
 * Queues kept cuts' backups, and deletes of them once their cuts are gone: a pipe of backups-worker's
 * job, then one here that saves how it went. Only a cut's video is backed up, since its thumbnail
 * and embed can be made from it again.
 *
 * Neither ever throws. The cut is kept or deleted by then, and `KeepService` queues again whatever
 * couldn't be.
 */
@Injectable()
export class CutBackupsService {
  private readonly logger = new Logger(CutBackupsService.name);

  constructor(
    private readonly store: CutBackupsStore,
    private readonly flows: FlowClient,
    private readonly backups: BackupsClient,
    private readonly environmentService: EnvironmentService,
  ) {}

  /**
   * Backs up a kept cut, unless it is already or is about to be. Returns whether this queued it.
   */
  async backUp(cutId: string): Promise<boolean> {
    return await this.queue(
      cutId,
      () =>
        this.store.claimBackup(
          cutId,
          this.environmentService.environment.clipperBackupBucket,
        ),
      ({ attempt, source, destination, sizeBytes }) =>
        this.flows.addPipe({
          idempotencyKey: `${cutId}-backup-${attempt}`,
          steps: [
            // Runs the next either way, so a failure is saved.
            this.backups.step(
              { source, destination, sizeBytes },
              { onFailure: 'run-parent' },
            ),
            pipeEnd(
              CLIPPER_QUEUE_CONFIG,
              'recordCutBackup',
              { cutId, attempt },
              CLIPPER_JOB_OPTIONS.recordCutBackup,
            ),
          ],
        }),
    );
  }

  /** Deletes a deleted cut's backup, unless it is already, or its backup isn't over yet. */
  async deleteBackup(cutId: string): Promise<void> {
    await this.queue(
      cutId,
      () => this.store.claimDelete(cutId),
      ({ attempt, bucket, key }) =>
        this.flows.addPipe({
          idempotencyKey: `${cutId}-backup-${attempt}`,
          steps: [
            this.backups.deleteStep(
              { bucket, key },
              { onFailure: 'run-parent' },
            ),
            pipeEnd(
              CLIPPER_QUEUE_CONFIG,
              'recordBackupDelete',
              { cutId, attempt },
              CLIPPER_JOB_OPTIONS.recordBackupDelete,
            ),
          ],
        }),
    );
  }

  private async queue<Claim extends { attempt: number }>(
    cutId: string,
    claim: () => Promise<Claim | null>,
    add: (claim: Claim) => Promise<unknown>,
  ): Promise<boolean> {
    try {
      const claimed = await claim();
      if (!claimed) return false;
      try {
        await add(claimed);
        return true;
      } catch (error) {
        await this.store.release(cutId, claimed.attempt);
        throw error;
      }
    } catch (error) {
      this.logger.error(
        `Cut ${cutId}: couldn't queue its backup or its backup's delete: ${messageOf(error)}`,
      );
      return false;
    }
  }
}
