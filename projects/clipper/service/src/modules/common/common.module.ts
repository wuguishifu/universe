import { Global, Module } from '@nestjs/common';

import { ConvexUsersService } from './convex-users.service';
import { MediaSigner } from './media-signer.service';
import { ProbeService } from './probe.service';

@Global()
@Module({
  providers: [ConvexUsersService, MediaSigner, ProbeService],
  exports: [ConvexUsersService, MediaSigner, ProbeService],
})
export class CommonModule {}
