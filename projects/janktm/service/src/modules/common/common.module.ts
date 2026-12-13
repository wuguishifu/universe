import { Global, Module } from '@nestjs/common';

import { AlbumEvents } from './album-events.service';
import { MediaSigner } from './media-signer.service';

@Global()
@Module({
  providers: [AlbumEvents, MediaSigner],
  exports: [AlbumEvents, MediaSigner],
})
export class CommonModule {}
