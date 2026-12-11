import { Module } from '@nestjs/common';

import { IndexingModule } from '../indexing/indexing.module';

import { AnalyzedProcessor } from './analyzed.processor';
import { DesktopProxyService } from './desktop-proxy.service';
import { FinalizeClipProcessor } from './finalize-clip.processor';
import { PipelineService } from './pipeline.service';

@Module({
  imports: [IndexingModule],
  providers: [
    PipelineService,
    DesktopProxyService,
    AnalyzedProcessor,
    FinalizeClipProcessor,
  ],
  exports: [PipelineService, DesktopProxyService],
})
export class PipelineModule {}
