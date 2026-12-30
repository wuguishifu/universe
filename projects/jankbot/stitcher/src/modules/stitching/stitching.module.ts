import { Module } from '@nestjs/common';

import { registerQueue } from '../../queues/queue';
import { EncodingModule } from '../encoding/encoding.module';

import { SessionBacklogService } from './session-backlog.service';
import { StitchSessionProcessor } from './stitch-session.processor';

@Module({
  imports: [
    EncodingModule,
    registerQueue('stitchSessions'),
    // Only read, to tell whether a session still has utterances on the way.
    registerQueue('utterances'),
    registerQueue('transcribedUtterances'),
  ],
  providers: [SessionBacklogService, StitchSessionProcessor],
})
export class StitchingModule {}
