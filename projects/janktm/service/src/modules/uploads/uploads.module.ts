import { Module } from '@nestjs/common';

import { BackupsModule } from '../backups/backups.module';
import { ProcessingModule } from '../processing/processing.module';

import { MetadataService } from './metadata.service';
import { PromoteUploadProcessor } from './promote-upload.processor';
import { UploadWatcher } from './upload-watcher.service';

@Module({
  imports: [ProcessingModule, BackupsModule],
  providers: [MetadataService, PromoteUploadProcessor, UploadWatcher],
})
export class UploadsModule {}
