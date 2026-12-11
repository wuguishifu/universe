import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';

import { ConvexAuthModule } from '@libs/nest-convex-auth';
import { DeadLetterModule } from '@libs/nest-dead-letter';
import { S3Module } from '@libs/nest-s3';
import { UniverseDbModule } from '@libs/nest-universe-db';
import { TrackingModule } from '@platform/analytics-client-nest';
import { EmbeddingsClientModule } from '@platform/embeddings-client-nest';
import { FfmpegClientModule } from '@platform/ffmpeg-client-nest';
import { NotificationsClientModule } from '@platform/notifications-client-nest';
import { TranscriptionClientModule } from '@platform/transcription-client-nest';

import {
  EnvironmentModule,
  EnvironmentService,
  PUBLIC_S3_STORE,
} from '../config/environment';
import { AnalysisModule } from '../modules/analysis/analysis.module';
import { ClipsModule } from '../modules/clips/clips.module';
import { CommonModule } from '../modules/common/common.module';
import { CutsModule } from '../modules/cuts/cuts.module';
import { GamesModule } from '../modules/games/games.module';
import { IndexingWorkersModule } from '../modules/indexing/indexing-workers.module';
import { OriginalsModule } from '../modules/originals/originals.module';
import { PipelineModule } from '../modules/pipeline/pipeline.module';
import { RunsModule } from '../modules/runs/runs.module';
import { SettingsModule } from '../modules/settings/settings.module';
import { QueueModule } from '../queues/queue.module';
import { StoreModule } from '../store/store.module';

import { AppController } from './app.controller';

@Module({
  imports: [
    EnvironmentModule,
    UniverseDbModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: ({ environment }: EnvironmentService) => ({
        connectionString: environment.universeDbConnectionString,
      }),
    }),
    ScheduleModule.forRoot(),
    QueueModule,
    // Pipeline flows: the ffmpeg worker's jobs as children of clipper's.
    FfmpegClientModule.forRoot(),
    // Indexing cuts for search, after the pipeline.
    TranscriptionClientModule.forRoot(),
    EmbeddingsClientModule.forRoot(),
    // Indexing's own jobs that fail for good are kept in Postgres, with a notification sent through
    // notifications-service's queue on the same Redis.
    NotificationsClientModule.forRoot({
      transport: 'queue',
      serviceName: 'clipper-service',
    }),
    DeadLetterModule.forRoot({ source: 'clipper-service' }),
    TrackingModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: (environmentService: EnvironmentService) => ({
        serviceName: 'clipper/service',
        enableBatching: true,
        analyticsServiceBaseUrl:
          environmentService.environment.analyticsServiceBaseUrl,
        analyticsServiceApiKey:
          environmentService.environment.analyticsServiceApiToken,
      }),
    }),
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
    ConvexAuthModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: ({ environment }: EnvironmentService) => ({
        convexUrl: environment.convexUrl,
        convexSiteUrl: environment.convexSiteUrl,
        app: 'clipper',
      }),
    }),
    StoreModule,
    CommonModule,
    RunsModule,
    ClipsModule,
    CutsModule,
    AnalysisModule,
    PipelineModule,
    OriginalsModule,
    SettingsModule,
    GamesModule,
    IndexingWorkersModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
