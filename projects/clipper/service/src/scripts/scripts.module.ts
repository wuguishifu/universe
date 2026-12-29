import { Module } from '@nestjs/common';

import { UniverseDbModule } from '@libs/nest-universe-db';
import { BackupsClientModule } from '@platform/backups-client-nest';
import { EmbeddingsClientModule } from '@platform/embeddings-client-nest';

import { EnvironmentModule, EnvironmentService } from '../config/environment';
import { DescriptionsModule } from '../modules/descriptions/descriptions.module';
import { CutBackupsService } from '../modules/keep/cut-backups.service';
import { QueueModule } from '../queues/queue.module';
import { StoreModule } from '../store/store.module';

/** Postgres, Redis and queueing. No workers run, so the service's own process the jobs. */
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
    EmbeddingsClientModule.forRoot(),
    BackupsClientModule.forRoot(),
    StoreModule,
    DescriptionsModule,
  ],
  // Not KeepModule, which has its workers and hourly job.
  providers: [CutBackupsService],
})
export class ScriptsModule {}
