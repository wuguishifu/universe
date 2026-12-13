import { Global, Module } from '@nestjs/common';

import { AlbumsStore } from './albums.store';
import { BackupsStore } from './backups.store';
import { ItemsStore } from './items.store';
import { ProcessingStore } from './processing.store';
import { UploadsStore } from './uploads.store';

/** The album's tables (the `janktm_album` Postgres schema, @projects/janktm-db-schema). */
@Global()
@Module({
  providers: [
    AlbumsStore,
    ItemsStore,
    UploadsStore,
    ProcessingStore,
    BackupsStore,
  ],
  exports: [
    AlbumsStore,
    ItemsStore,
    UploadsStore,
    ProcessingStore,
    BackupsStore,
  ],
})
export class StoreModule {}
