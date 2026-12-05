import { Module } from '@nestjs/common';

import { BackupsModule } from '../backups/backups.module';
import { ProcessingModule } from '../processing/processing.module';

import { TaskWatcher } from './task-watcher.service';
import { TaskProcessor } from './task.processor';

@Module({
  imports: [ProcessingModule, BackupsModule],
  providers: [TaskProcessor, TaskWatcher],
})
export class TasksModule {}
