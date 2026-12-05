import { Module } from '@nestjs/common';

import { PipelineModule } from '../pipeline/pipeline.module';

import { ClipsController } from './clips.controller';
import { ClipsService } from './clips.service';

@Module({
  imports: [PipelineModule],
  controllers: [ClipsController],
  providers: [ClipsService],
})
export class ClipsModule {}
