import { Module } from '@nestjs/common';

import { FavoritesService } from './favorites.service';
import { FavoritesStore } from './favorites.store';
import { LibraryController } from './library.controller';

@Module({
  controllers: [LibraryController],
  providers: [FavoritesStore, FavoritesService],
})
export class LibraryModule {}
