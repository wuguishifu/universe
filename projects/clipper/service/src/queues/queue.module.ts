import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';

import { EnvironmentModule } from '../config/environment';

import { BullOptionsFactory, registerQueue } from './queue';

@Module({
  imports: [
    BullModule.forRootAsync({
      imports: [EnvironmentModule],
      useClass: BullOptionsFactory,
    }),
    registerQueue('analyze'),
    registerQueue('analyzed'),
    registerQueue('finalize'),
    registerQueue('finalizeEdit'),
    registerQueue('finalizeDetect'),
    registerQueue('describeCut'),
    registerQueue('storeCutEmbedding'),
    registerQueue('recordCutBackup'),
    registerQueue('recordBackupDelete'),
  ],
})
export class QueueModule {}
