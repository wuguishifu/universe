import { Module } from '@nestjs/common';

import { IndexingModule } from '../indexing/indexing.module';

import { FinalizeClipProcessor } from './finalize-clip.processor';
import { PipelineService } from './pipeline.service';

@Module({
  imports: [IndexingModule],
  providers: [PipelineService, FinalizeClipProcessor],
  exports: [PipelineService],
})
export class PipelineModule {}
