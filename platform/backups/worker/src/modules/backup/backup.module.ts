import { Module } from '@nestjs/common';

import { BullQueueModule } from '@libs/queue';
import { BACKUPS_QUEUE_CONFIG } from '@platform/backups-contracts';

import { BackupStore } from './backup-store';
import { BackupProcessor } from './backup.processor';
import { DeleteBackupProcessor } from './delete-backup.processor';

@Module({
  imports: [
    BullQueueModule.register(BACKUPS_QUEUE_CONFIG, 'backup'),
    BullQueueModule.register(BACKUPS_QUEUE_CONFIG, 'delete'),
  ],
  providers: [BackupProcessor, DeleteBackupProcessor, BackupStore],
})
export class BackupModule {}
