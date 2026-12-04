import { Module } from '@nestjs/common';

import { S3Module } from '@libs/nest-s3';
import { UniverseDbModule } from '@libs/nest-universe-db';
import { TrackingModule } from '@platform/analytics-client-nest';
import { EmbeddingsClientModule } from '@platform/embeddings-client-nest';

import { EnvironmentModule, EnvironmentService } from '../config/environment';
import { DiscordModule } from '../modules/discord/discord.module';
import { IndexingModule } from '../modules/indexing/indexing.module';
import { ScraperModule } from '../modules/scraper/scraper.module';
import { QueueModule } from '../queues/queue.module';

import { AppController } from './app.controller';

@Module({
  imports: [
    EnvironmentModule,
    QueueModule,
    TrackingModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: (environmentService: EnvironmentService) => ({
        serviceName: 'insights/discord-bot',
        enableBatching: true,
        analyticsServiceBaseUrl:
          environmentService.environment.analyticsServiceBaseUrl,
        analyticsServiceApiKey:
          environmentService.environment.analyticsServiceApiToken,
      }),
    }),
    UniverseDbModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => ({
        connectionString: env.environment.universeDbConnectionString,
      }),
    }),
    S3Module.forRootAsync({
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => env.environment.s3,
    }),
    // Reuses QueueModule's Redis connection: the embedding flows' queues must share a Redis.
    EmbeddingsClientModule.forRoot(),
    DiscordModule,
    ScraperModule,
    IndexingModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
