import { Module } from '@nestjs/common';

import { IndexingModule } from '../indexing/indexing.module';

import { CutsController } from './cuts.controller';
import { CutsService } from './cuts.service';
import { LibraryController } from './library.controller';

@Module({
  imports: [IndexingModule],
  controllers: [CutsController, LibraryController],
  providers: [CutsService],
})
export class CutsModule {}
