import { WorkerHost } from '@nestjs/bullmq';

import { UniverseProcessor } from '@libs/queue';
import {
  POSTGRES_BACKUPS_QUEUE_CONFIG,
  type PostgresBackupsJob,
} from '@platform/postgres-backups-contracts';

import { ChecksService } from './checks.service';

/**
 * Runs the checks on a schedule of their own (see `SchedulesService`), so a schedule that stops
 * backing up altogether is still noticed.
 */
@UniverseProcessor(POSTGRES_BACKUPS_QUEUE_CONFIG, 'check')
export class CheckProcessor extends WorkerHost {
  constructor(private readonly checks: ChecksService) {
    super();
  }

  override async process(_job: PostgresBackupsJob<'check'>): Promise<void> {
    await this.checks.run();
  }
}
