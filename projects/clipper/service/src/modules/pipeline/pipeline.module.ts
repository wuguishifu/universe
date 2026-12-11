import { Module } from '@nestjs/common';

import { IndexingModule } from '../indexing/indexing.module';

import { AnalyzedProcessor } from './analyzed.processor';
import { FinalizeClipProcessor } from './finalize-clip.processor';
import { PipelineService } from './pipeline.service';

@Module({
  imports: [IndexingModule],
  providers: [PipelineService, AnalyzedProcessor, FinalizeClipProcessor],
  exports: [PipelineService],
})
export class PipelineModule {}
