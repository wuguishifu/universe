import { Module } from '@nestjs/common';

import { BackupService } from './backup.service';
import { BackupsController } from './backups.controller';
import { RecordBackupProcessor } from './record-backup.processor';
import { RetryBackupsProcessor } from './retry-backups.processor';

@Module({
  controllers: [BackupsController],
  providers: [BackupService, RecordBackupProcessor, RetryBackupsProcessor],
  exports: [BackupService],
})
export class BackupsModule {}
