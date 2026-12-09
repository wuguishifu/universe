import { Module } from '@nestjs/common';

import { UniverseDbModule } from '@libs/nest-universe-db';
import { EmbeddingsClientModule } from '@platform/embeddings-client-nest';
import { TranscriptionClientModule } from '@platform/transcription-client-nest';

import { EnvironmentModule, EnvironmentService } from '../config/environment';
import { IndexingModule } from '../modules/indexing/indexing.module';
import { QueueModule } from '../queues/queue.module';
import { StoreModule } from '../store/store.module';

/**
 * What scripts need to queue indexing: the service's config, Postgres and Redis. No workers run,
 * so the service's own processes the jobs.
 */
@Module({
  imports: [
    EnvironmentModule,
    UniverseDbModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: ({ environment }: EnvironmentService) => ({
        connectionString: environment.universeDbConnectionString,
      }),
    }),
    QueueModule,
    TranscriptionClientModule.forRoot(),
    EmbeddingsClientModule.forRoot(),
    StoreModule,
    IndexingModule,
  ],
})
export class ScriptsModule {}
