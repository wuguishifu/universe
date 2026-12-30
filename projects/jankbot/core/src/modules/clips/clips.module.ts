import { Module } from '@nestjs/common';

import { registerQueue } from '../../queues/queue';
import { VoiceModule } from '../voice/voice.module';

import { ClipCommand } from './clip.command';
import { DeliverClipProcessor } from './deliver-clip.processor';

@Module({
  imports: [registerQueue('deliverClips'), VoiceModule],
  providers: [ClipCommand, DeliverClipProcessor],
  exports: [ClipCommand],
})
export class ClipsModule {}
