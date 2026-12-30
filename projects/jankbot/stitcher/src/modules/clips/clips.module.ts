import { Module } from '@nestjs/common';

import { registerQueue } from '../../queues/queue';
import { EncodingModule } from '../encoding/encoding.module';

import { ClipProcessor } from './clip.processor';

@Module({
  imports: [registerQueue('clips'), EncodingModule],
  providers: [ClipProcessor],
})
export class ClipsModule {}
