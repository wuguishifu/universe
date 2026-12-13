import { Module } from '@nestjs/common';

import { AlbumsController } from './albums.controller';
import { LegacyItemsStore } from './legacy-items.store';

@Module({
  controllers: [AlbumsController],
  providers: [LegacyItemsStore],
})
export class AlbumsModule {}
