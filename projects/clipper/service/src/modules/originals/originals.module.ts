import { Module } from '@nestjs/common';

import { DescriptionsModule } from '../descriptions/descriptions.module';

import { FinalizeDetectProcessor } from './finalize-detect.processor';
import { FinalizeEditProcessor } from './finalize-edit.processor';
import { OriginalsController } from './originals.controller';
import { OriginalsService } from './originals.service';

@Module({
  imports: [DescriptionsModule],
  controllers: [OriginalsController],
  providers: [OriginalsService, FinalizeEditProcessor, FinalizeDetectProcessor],
  exports: [OriginalsService],
})
export class OriginalsModule {}
