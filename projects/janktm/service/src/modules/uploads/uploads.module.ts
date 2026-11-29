import { Module } from '@nestjs/common';

import { ProcessingModule } from '../processing/processing.module';
import { MetadataService } from '../scan/metadata.service';

import { PromoteUploadProcessor } from './promote-upload.processor';
import { UploadWatcher } from './upload-watcher.service';

@Module({
  imports: [ProcessingModule],
  providers: [MetadataService, PromoteUploadProcessor, UploadWatcher],
})
export class UploadsModule {}
