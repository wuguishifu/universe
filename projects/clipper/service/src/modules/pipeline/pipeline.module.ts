import { Module } from '@nestjs/common';

import { FinalizeClipProcessor } from './finalize-clip.processor';
import { PipelineService } from './pipeline.service';

@Module({
  providers: [PipelineService, FinalizeClipProcessor],
  exports: [PipelineService],
})
export class PipelineModule {}
