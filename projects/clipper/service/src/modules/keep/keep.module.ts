import { Module } from '@nestjs/common';

import { CutBackupsService } from './cut-backups.service';
import { KeepService } from './keep.service';
import { RecordBackupDeleteProcessor } from './record-backup-delete.processor';
import { RecordCutBackupProcessor } from './record-cut-backup.processor';

@Module({
  providers: [
    KeepService,
    CutBackupsService,
    RecordCutBackupProcessor,
    RecordBackupDeleteProcessor,
  ],
  exports: [KeepService],
})
export class KeepModule {}
