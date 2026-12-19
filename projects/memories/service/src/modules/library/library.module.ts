import { Module } from '@nestjs/common';

import { ThreadsModule } from '../threads/threads.module';

import { LibraryController } from './library.controller';

@Module({ imports: [ThreadsModule], controllers: [LibraryController] })
export class LibraryModule {}
