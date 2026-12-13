import { Module } from '@nestjs/common';

import { BackupsModule } from '../backups/backups.module';
import { ProcessingModule } from '../processing/processing.module';

import { MetadataService } from './metadata.service';
import { PromoteUploadProcessor } from './promote-upload.processor';
import { UploadsUpkeep } from './uploads-upkeep.service';
import { UploadsController } from './uploads.controller';
import { UploadsService } from './uploads.service';

@Module({
  imports: [ProcessingModule, BackupsModule],
  controllers: [UploadsController],
  providers: [
    MetadataService,
    PromoteUploadProcessor,
    UploadsService,
    UploadsUpkeep,
  ],
})
export class UploadsModule {}
