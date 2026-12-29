import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';

import { LiveEventsModule } from '@libs/live-events-nest';
import { ConvexAuthModule } from '@libs/nest-convex-auth';
import { createOrpcModule } from '@libs/nest-orpc';
import { S3Module } from '@libs/nest-s3';
import { UniverseDbModule } from '@libs/nest-universe-db';
import {
  PHOTOS_LIBRARY_PUBLIC_S3_STORE,
  PhotosLibraryModule,
} from '@libs/photos-library-core';
import { TrackingModule } from '@platform/analytics-client-nest';
import { BackupsClientModule } from '@platform/backups-client-nest';
import { FfmpegClientModule } from '@platform/ffmpeg-client-nest';
import { memoriesSchema } from '@projects/memories-db-schema';

import { EnvironmentModule, EnvironmentService } from '../config/environment';
import { memoriesAlbumAccess } from '../modules/albums/album-access';
import { AlbumsModule } from '../modules/albums/albums.module';
import { BackupsModule } from '../modules/backups/backups.module';
import { placeCollectionUpload } from '../modules/collections/collection-items';
import { CollectionsModule } from '../modules/collections/collections.module';
import { EventsModule } from '../modules/events/events.module';
import { LibraryModule } from '../modules/library/library.module';
import { ProcessingModule } from '../modules/processing/processing.module';
import { UploadsModule } from '../modules/uploads/uploads.module';
import { QueueModule } from '../queues/queue.module';

import { AppController } from './app.controller';

@Module({
  imports: [
    EnvironmentModule,
    createOrpcModule(),
    ScheduleModule.forRoot(),
    QueueModule,
    S3Module.forRootAsync({
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => env.environment.s3,
    }),
    S3Module.forRootAsync({
      name: PHOTOS_LIBRARY_PUBLIC_S3_STORE,
      inject: [EnvironmentService],
      useFactory: ({
        environment: { s3, s3PublicEndpoint },
      }: EnvironmentService) => s3 && { ...s3, endpoint: s3PublicEndpoint },
    }),
    // Reuses QueueModule's Redis connection: the ffmpeg flows' queues must share a Redis.
    FfmpegClientModule.forRoot(),
    // The same for backups-worker's.
    BackupsClientModule.forRoot(),
    UniverseDbModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => ({
        connectionString: env.environment.universeDbConnectionString,
      }),
    }),
    ConvexAuthModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: ({ environment }: EnvironmentService) => ({
        convexUrl: environment.convexUrl,
        convexSiteUrl: environment.convexSiteUrl,
        app: 'memories',
      }),
    }),
    TrackingModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: ({ environment }: EnvironmentService) => ({
        serviceName: 'memories/service',
        enableBatching: true,
        analyticsServiceBaseUrl: environment.analyticsServiceBaseUrl,
        analyticsServiceApiKey: environment.analyticsServiceApiToken,
      }),
    }),
    // Live events stay in this process, so the service runs as one instance.
    LiveEventsModule.forRoot(),
    // The library: the `memories` schema and its buckets, with shared albums.
    PhotosLibraryModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: ({ environment }: EnvironmentService) => {
        const { s3, s3PublicEndpoint } = environment;
        if (!s3?.region) throw new Error('The library needs the S3 store');
        return {
          schema: memoriesSchema,
          access: memoriesAlbumAccess,
          uploadPlaced: placeCollectionUpload,
          config: {
            buckets: {
              incoming: environment.memoriesIncomingBucket,
              originals: environment.memoriesOriginalsBucket,
              derived: environment.memoriesDerivedBucket,
              backup: environment.memoriesBackupBucket,
            },
            uploadSigning: {
              endpoint: s3PublicEndpoint,
              region: s3.region,
              accessKeyId: s3.accessKeyId,
              secretAccessKey: s3.secretAccessKey,
            },
            defaultTimeZone: environment.memoriesDefaultTimeZone,
            uploadsWithoutAlbum: true,
          },
        };
      },
    }),
    AlbumsModule,
    CollectionsModule,
    LibraryModule,
    ProcessingModule,
    UploadsModule,
    BackupsModule,
    EventsModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
