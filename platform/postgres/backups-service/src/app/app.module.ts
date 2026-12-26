import { Module } from '@nestjs/common';

import { DeadLetterModule } from '@libs/nest-dead-letter';
import { createOrpcModule } from '@libs/nest-orpc';
import { RedisCacheModule } from '@libs/nest-redis-cache';
import { UniverseDbModule } from '@libs/nest-universe-db';
import { BullRootModule } from '@libs/queue';
import { NotificationsClientModule } from '@platform/notifications-client-nest';
import { POSTGRES_BACKUPS_QUEUE_PREFIX } from '@platform/postgres-backups-contracts';

import { EnvironmentModule, EnvironmentService } from '../config/environment';
import { BackupsModule } from '../modules/backups/backups.module';

import { AppController } from './app.controller';

@Module({
  imports: [
    EnvironmentModule,
    createOrpcModule(),
    BullRootModule.forRootAsync({
      imports: [EnvironmentModule],
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => ({
        redisUrl: env.environment.redisUrl,
        prefix: POSTGRES_BACKUPS_QUEUE_PREFIX,
      }),
    }),
    // Which alerts were sent recently (see AlertsService).
    RedisCacheModule.forRootAsync({
      imports: [EnvironmentModule],
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => ({
        url: env.environment.redisUrl,
      }),
    }),
    UniverseDbModule.forRootAsync({
      imports: [EnvironmentModule],
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => ({
        connectionString: env.environment.universeDbConnectionString,
      }),
    }),
    // Same Redis as notifications-service, so alerts and dead letters go straight to its queue.
    NotificationsClientModule.forRoot({
      transport: 'queue',
      serviceName: 'postgres-backups-service',
    }),
    DeadLetterModule.forRoot({ source: 'postgres-backups-service' }),
    BackupsModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
