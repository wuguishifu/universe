import { Global, Module } from '@nestjs/common';

import { ConvexUsersService } from './convex-users.service';
import { MediaSigner } from './media-signer.service';

@Global()
@Module({
  providers: [ConvexUsersService, MediaSigner],
  exports: [ConvexUsersService, MediaSigner],
})
export class CommonModule {}
