import { Module } from '@nestjs/common';

import { CollectionsController } from './collections.controller';
import { CollectionsService } from './collections.service';
import { CollectionsStore } from './collections.store';

@Module({
  controllers: [CollectionsController],
  providers: [CollectionsStore, CollectionsService],
})
export class CollectionsModule {}
