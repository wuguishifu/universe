import { Module } from '@nestjs/common';

import { AnalysisModule } from '../analysis/analysis.module';

import { DescribeCutProcessor } from './describe-cut.processor';
import { DescriberService } from './describer.service';
import { DescriptionsModule } from './descriptions.module';
import { StoreCutEmbeddingProcessor } from './store-cut-embedding.processor';

@Module({
  imports: [DescriptionsModule, AnalysisModule],
  providers: [
    DescriberService,
    DescribeCutProcessor,
    StoreCutEmbeddingProcessor,
  ],
})
export class DescriptionsWorkersModule {}
