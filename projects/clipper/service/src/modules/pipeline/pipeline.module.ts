import { Module } from '@nestjs/common';

import { DescriptionsModule } from '../descriptions/descriptions.module';
import { KeepModule } from '../keep/keep.module';

import { AnalyzedProcessor } from './analyzed.processor';
import { DesktopProxyService } from './desktop-proxy.service';
import { FinalizeClipProcessor } from './finalize-clip.processor';
import { PipelineService } from './pipeline.service';

@Module({
  imports: [DescriptionsModule, KeepModule],
  providers: [
    PipelineService,
    DesktopProxyService,
    AnalyzedProcessor,
    FinalizeClipProcessor,
  ],
  exports: [PipelineService, DesktopProxyService],
})
export class PipelineModule {}
