import { Module } from '@nestjs/common';

import { AlbumsController } from './albums.controller';
import { MembersService } from './members.service';
import { MembersStore } from './members.store';

@Module({
  controllers: [AlbumsController],
  providers: [MembersStore, MembersService],
})
export class AlbumsModule {}
