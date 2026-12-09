import { Module } from '@nestjs/common';

import { IndexingModule } from '../indexing/indexing.module';

import { FinalizeEditProcessor } from './finalize-edit.processor';
import { OriginalsController } from './originals.controller';
import { OriginalsService } from './originals.service';

@Module({
  imports: [IndexingModule],
  controllers: [OriginalsController],
  providers: [OriginalsService, FinalizeEditProcessor],
  exports: [OriginalsService],
})
export class OriginalsModule {}
