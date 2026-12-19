import { Module } from '@nestjs/common';

import { ThreadsController } from './threads.controller';
import { ThreadsService } from './threads.service';
import { ThreadsStore } from './threads.store';

@Module({
  controllers: [ThreadsController],
  providers: [ThreadsStore, ThreadsService],
  exports: [ThreadsService],
})
export class ThreadsModule {}
