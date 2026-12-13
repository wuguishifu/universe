import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';

import { LiveEventsModule } from '@libs/live-events-nest';
import { ConvexAuthModule } from '@libs/nest-convex-auth';
import { RedisCacheModule } from '@libs/nest-redis-cache';
import { S3Module } from '@libs/nest-s3';
import { UniverseDbModule } from '@libs/nest-universe-db';
import { BackupsClientModule } from '@platform/backups-client-nest';
import { EmbeddingsClientModule } from '@platform/embeddings-client-nest';
import { FfmpegClientModule } from '@platform/ffmpeg-client-nest';

import {
  EnvironmentModule,
  EnvironmentService,
  PUBLIC_S3_STORE,
} from '../config/environment';
import { AlbumsModule } from '../modules/albums/albums.module';
import { CommonModule } from '../modules/common/common.module';
import { EventsModule } from '../modules/events/events.module';
import { ProcessingModule } from '../modules/processing/processing.module';
import { SearchModule } from '../modules/search/search.module';
import { UploadsModule } from '../modules/uploads/uploads.module';
import { QueueModule } from '../queues/queue.module';
import { StoreModule } from '../store/store.module';

import { AppController } from './app.controller';

@Module({
  imports: [
    EnvironmentModule,
    ScheduleModule.forRoot(),
    QueueModule,
    S3Module.forRootAsync({
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => env.environment.s3,
    }),
    S3Module.forRootAsync({
      name: PUBLIC_S3_STORE,
      inject: [EnvironmentService],
      useFactory: ({
        environment: { s3, s3PublicEndpoint },
      }: EnvironmentService) => s3 && { ...s3, endpoint: s3PublicEndpoint },
    }),
    // Reuses QueueModule's Redis connection: the ffmpeg flows' queues must share a Redis.
    FfmpegClientModule.forRoot(),
    // The same for backups-worker's, and the embeddings worker's.
    BackupsClientModule.forRoot(),
    EmbeddingsClientModule.forRoot(),
    // Search results, so a shared search link doesn't run the search again.
    RedisCacheModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => ({
        url: env.environment.redisUrl,
      }),
    }),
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
        app: 'janktm',
      }),
    }),
    // Live events stay in this process, so the service runs as one instance.
    LiveEventsModule.forRoot(),
    StoreModule,
    CommonModule,
    AlbumsModule,
    ProcessingModule,
    UploadsModule,
    EventsModule,
    SearchModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
