import { Module } from '@nestjs/common';

import { CutsController } from './cuts.controller';
import { CutsService } from './cuts.service';
import { LibraryController } from './library.controller';

@Module({
  controllers: [CutsController, LibraryController],
  providers: [CutsService],
})
export class CutsModule {}
