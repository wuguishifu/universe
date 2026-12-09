import { Module } from '@nestjs/common';

import { BullQueueModule } from '@libs/queue';
import { POSTGRES_BACKUPS_QUEUE_CONFIG } from '@platform/postgres-backups-contracts';

import { BackupConfigModule } from '../../config/backup-config';

import { AlertsService } from './alerts.service';
import { BackupInventoryService } from './backup-inventory.service';
import { BackupStore } from './backup-store';
import { BackupProcessor } from './backup.processor';
import { CatalogService } from './catalog.service';
import { CheckProcessor } from './check.processor';
import { ChecksService } from './checks.service';
import { BACKUP_JOB_OPTIONS, CHECK_JOB_OPTIONS } from './job-options';
import { SchedulesService } from './schedules.service';
import { StatusController } from './status.controller';
import { StatusService } from './status.service';

@Module({
  imports: [
    BackupConfigModule,
    BullQueueModule.register(
      POSTGRES_BACKUPS_QUEUE_CONFIG,
      'backup',
      BACKUP_JOB_OPTIONS,
    ),
    BullQueueModule.register(
      POSTGRES_BACKUPS_QUEUE_CONFIG,
      'check',
      CHECK_JOB_OPTIONS,
    ),
  ],
  controllers: [StatusController],
  providers: [
    AlertsService,
    BackupInventoryService,
    BackupProcessor,
    BackupStore,
    CatalogService,
    CheckProcessor,
    ChecksService,
    SchedulesService,
    StatusService,
  ],
})
export class BackupsModule {}
