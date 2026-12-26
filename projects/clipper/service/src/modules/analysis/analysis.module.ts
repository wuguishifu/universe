import { Module } from '@nestjs/common';

import { AnalysisService } from './analysis.service';
import { AnalyzeClipProcessor } from './analyze-clip.processor';
import { GeminiService } from './gemini.service';
import { MediaService } from './media.service';
import { StuckClipJobsService } from './stuck-clip-jobs.service';

@Module({
  providers: [
    AnalyzeClipProcessor,
    AnalysisService,
    GeminiService,
    MediaService,
    StuckClipJobsService,
  ],
  exports: [GeminiService],
})
export class AnalysisModule {}
