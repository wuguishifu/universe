import { Module } from '@nestjs/common';

import { CutsController } from './cuts.controller';
import { CutsService } from './cuts.service';
import { LibraryController } from './library.controller';
import { UsersController } from './users.controller';

@Module({
  controllers: [CutsController, LibraryController, UsersController],
  providers: [CutsService],
})
export class CutsModule {}
