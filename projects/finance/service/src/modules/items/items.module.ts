import { Module } from '@nestjs/common';

import { SyncModule } from '../sync/sync.module';

import { ItemsController } from './items.controller';
import { ItemsService } from './items.service';
import { QueriesController } from './queries.controller';

@Module({
  imports: [SyncModule],
  controllers: [ItemsController, QueriesController],
  providers: [ItemsService],
  exports: [ItemsService],
})
export class ItemsModule {}
