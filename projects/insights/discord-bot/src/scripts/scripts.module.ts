import { Global, Module } from '@nestjs/common';
import { REST } from 'discord.js';

import { S3Module } from '@libs/nest-s3';
import { UniverseDbModule } from '@libs/nest-universe-db';
import { TrackingModule } from '@platform/analytics-client-nest';
import { EmbeddingsClientModule } from '@platform/embeddings-client-nest';

import { EnvironmentModule, EnvironmentService } from '../config/environment';
import { DISCORD_REST, ScraperModule } from '../modules/scraper/scraper.module';
import { QueueModule } from '../queues/queue.module';

/** Discord's HTTP API with the bot's token. Scripts never open a gateway connection. */
@Global()
@Module({
  providers: [
    {
      provide: DISCORD_REST,
      inject: [EnvironmentService],
      useFactory: (environmentService: EnvironmentService) =>
        new REST().setToken(environmentService.environment.discordToken),
    },
  ],
  exports: [DISCORD_REST],
})
class DiscordRestModule {}

/** What every script needs: the bot's config, Postgres, S3, analytics and the scraper. */
@Module({
  imports: [
    EnvironmentModule,
    TrackingModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: (environmentService: EnvironmentService) => ({
        serviceName: 'insights/discord-bot-scripts',
        // Sent as they happen: a script exits as soon as it's done.
        enableBatching: false,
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
    // Deleting messages (purging a channel) deletes their images' copies too.
    S3Module.forRootAsync({
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => env.environment.s3,
    }),
    DiscordRestModule,
    ScraperModule,
  ],
})
export class ScriptsModule {}

/** Adds the embeddings client, for scripts that embed (it needs Redis). */
@Module({
  imports: [ScriptsModule, QueueModule, EmbeddingsClientModule.forRoot()],
})
export class EmbeddingScriptsModule {}
