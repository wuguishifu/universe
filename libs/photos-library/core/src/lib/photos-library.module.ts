import {
  type DynamicModule,
  type InjectionToken,
  Module,
  type ModuleMetadata,
  type OptionalFactoryDependency,
} from '@nestjs/common';

import { BullQueueModule } from '@libs/queue';

import { EVERY_ALBUM, PHOTOS_LIBRARY_ACCESS } from './access';
import { AlbumsService } from './albums/albums.service';
import { BackupService } from './backups/backup.service';
import { RecordBackupProcessor } from './backups/record-backup.processor';
import { RetryBackupsProcessor } from './backups/retry-backups.processor';
import { AlbumEvents } from './common/album-events.service';
import { ItemPresenter } from './common/item-presenter.service';
import { MediaSigner } from './common/media-signer.service';
import {
  PHOTOS_LIBRARY_CONFIG,
  PHOTOS_LIBRARY_OPTIONS,
  type PhotosLibraryOptions,
} from './config';
import { DeleteObjectProcessor } from './deletes/delete-object.processor';
import { DeletesService } from './deletes/deletes.service';
import { LibraryService } from './library/library.service';
import { OriginalsService } from './originals/originals.service';
import { CompleteItemProcessor } from './processing/complete-item.processor';
import { ProcessingService } from './processing/processing.service';
import { ReprocessProcessor } from './processing/reprocess.processor';
import {
  PHOTOS_LIBRARY_JOB_OPTIONS,
  PHOTOS_LIBRARY_QUEUE_CONFIG,
  type PhotosLibraryQueueKey,
} from './queue';
import { AlbumsStore } from './store/albums.store';
import { BackupsStore } from './store/backups.store';
import { ItemsStore } from './store/items.store';
import { ProcessingStore } from './store/processing.store';
import { UploadsStore } from './store/uploads.store';
import { LibraryTables } from './tables';
import { MetadataService } from './uploads/metadata.service';
import { PromoteUploadProcessor } from './uploads/promote-upload.processor';
import { UploadsUpkeep } from './uploads/uploads-upkeep.service';
import { UploadsService } from './uploads/uploads.service';

export type PhotosLibraryModuleAsyncOptions = Pick<
  ModuleMetadata,
  'imports'
> & {
  inject?: (InjectionToken | OptionalFactoryDependency)[];
  useFactory: (
    ...args: never[]
  ) => PhotosLibraryOptions | Promise<PhotosLibraryOptions>;
};

const registerQueue = (queueKey: PhotosLibraryQueueKey) =>
  BullQueueModule.register(
    PHOTOS_LIBRARY_QUEUE_CONFIG,
    queueKey,
    PHOTOS_LIBRARY_JOB_OPTIONS[queueKey],
  );

/** What the app's controllers and its own modules can use. */
const exported = [
  LibraryTables,
  AlbumsStore,
  ItemsStore,
  UploadsStore,
  ProcessingStore,
  BackupsStore,
  AlbumEvents,
  MediaSigner,
  AlbumsService,
  LibraryService,
  OriginalsService,
  UploadsService,
  ProcessingService,
  BackupService,
];

/**
 * A photos library: its albums, uploads, processing and backups, in the app's own tables and
 * buckets. The app keeps its controllers (and its auth), and registers what this needs:
 * `UniverseDbModule`, `S3Module` twice (the default store, and `PHOTOS_LIBRARY_PUBLIC_S3_STORE`),
 * `BullRootModule` with the app's own prefix, `FfmpegClientModule`, `BackupsClientModule`,
 * `LiveEventsModule`, `TrackingModule` and `ScheduleModule`.
 */
@Module({})
export class PhotosLibraryModule {
  public static forRootAsync({
    imports = [],
    inject = [],
    useFactory,
  }: PhotosLibraryModuleAsyncOptions): DynamicModule {
    return {
      module: PhotosLibraryModule,
      global: true,
      imports: [
        ...imports,
        registerQueue('reprocess'),
        registerQueue('complete'),
        registerQueue('promote'),
        registerQueue('recordBackup'),
        registerQueue('retryBackups'),
        registerQueue('deleteObject'),
      ],
      providers: [
        { provide: PHOTOS_LIBRARY_OPTIONS, inject, useFactory },
        {
          provide: PHOTOS_LIBRARY_CONFIG,
          inject: [PHOTOS_LIBRARY_OPTIONS],
          useFactory: ({ config }: PhotosLibraryOptions) => config,
        },
        {
          provide: PHOTOS_LIBRARY_ACCESS,
          inject: [PHOTOS_LIBRARY_OPTIONS],
          useFactory: ({ access }: PhotosLibraryOptions) =>
            access ?? EVERY_ALBUM,
        },
        ...exported,
        DeletesService,
        ItemPresenter,
        MetadataService,
        UploadsUpkeep,
        CompleteItemProcessor,
        ReprocessProcessor,
        PromoteUploadProcessor,
        RecordBackupProcessor,
        RetryBackupsProcessor,
        DeleteObjectProcessor,
      ],
      exports: [PHOTOS_LIBRARY_CONFIG, ...exported],
    };
  }
}
