import { Module } from '@nestjs/common';

import { BullFlowModule } from '@libs/queue';
import {
  CLIP_SECONDS,
  VOICE_COMMAND_TIMEOUT_MS,
} from '@projects/jankbot-contracts';

import { registerQueue } from '../../queues/queue';

import { ClipService } from './clip.service';
import { RecentAudio } from './recent-audio';
import { VoiceBotHeartbeatService } from './voice-bot-heartbeat.service';
import { VoiceCommandWorker } from './voice-command.worker';
import { VoiceSessionService } from './voice-session.service';
import { VoiceSessionStore } from './voice-session.store';

@Module({
  imports: [
    BullFlowModule.forRoot(),
    registerQueue('utterances'),
    registerQueue('stitchSessions'),
  ],
  providers: [
    {
      provide: RecentAudio,
      // A clip ends when it was asked for, which can be as long ago as core waits for an answer.
      useFactory: () =>
        new RecentAudio(CLIP_SECONDS.max * 1000 + VOICE_COMMAND_TIMEOUT_MS),
    },
    ClipService,
    VoiceSessionStore,
    VoiceSessionService,
    VoiceBotHeartbeatService,
    VoiceCommandWorker,
  ],
})
export class VoiceModule {}
