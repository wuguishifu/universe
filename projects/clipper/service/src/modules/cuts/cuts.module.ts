import { Module } from '@nestjs/common';

import { DescriptionsModule } from '../descriptions/descriptions.module';

import { CutsController } from './cuts.controller';
import { CutsService } from './cuts.service';
import { LibraryController } from './library.controller';
import { UsersController } from './users.controller';

@Module({
  imports: [DescriptionsModule],
  controllers: [CutsController, LibraryController, UsersController],
  providers: [CutsService],
})
export class CutsModule {}
