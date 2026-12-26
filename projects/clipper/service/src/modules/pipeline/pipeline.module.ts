import { Module } from '@nestjs/common';

import { DescriptionsModule } from '../descriptions/descriptions.module';

import { AnalyzedProcessor } from './analyzed.processor';
import { DesktopProxyService } from './desktop-proxy.service';
import { FinalizeClipProcessor } from './finalize-clip.processor';
import { PipelineService } from './pipeline.service';

@Module({
  imports: [DescriptionsModule],
  providers: [
    PipelineService,
    DesktopProxyService,
    AnalyzedProcessor,
    FinalizeClipProcessor,
  ],
  exports: [PipelineService, DesktopProxyService],
})
export class PipelineModule {}
