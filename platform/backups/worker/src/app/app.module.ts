import { Module } from '@nestjs/common';

import { DeadLetterModule } from '@libs/nest-dead-letter';
import { S3Module } from '@libs/nest-s3';
import { UniverseDbModule } from '@libs/nest-universe-db';
import { BullRootModule } from '@libs/queue';
import { BACKUPS_QUEUE_PREFIX } from '@platform/backups-contracts';
import { NotificationsClientModule } from '@platform/notifications-client-nest';

import { EnvironmentModule, EnvironmentService } from '../config/environment';
import { BACKUP_STORE } from '../modules/backup/backup-store';
import { BackupModule } from '../modules/backup/backup.module';

@Module({
  imports: [
    EnvironmentModule,
    BullRootModule.forRootAsync({
      imports: [EnvironmentModule],
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => ({
        redisUrl: env.environment.redisUrl,
        prefix: BACKUPS_QUEUE_PREFIX,
      }),
    }),
    // Where backups come from (Garage).
    S3Module.forRootAsync({
      imports: [EnvironmentModule],
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => env.environment.s3,
    }),
    // Where they go (AWS).
    S3Module.forRootAsync({
      name: BACKUP_STORE,
      imports: [EnvironmentModule],
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => env.environment.backupS3,
    }),
    UniverseDbModule.forRootAsync({
      imports: [EnvironmentModule],
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => ({
        connectionString: env.environment.universeDbConnectionString,
      }),
    }),
    // Same Redis as notifications-service, so dead letters can notify straight through its queue.
    NotificationsClientModule.forRoot({
      transport: 'queue',
      serviceName: 'backups-worker',
    }),
    DeadLetterModule.forRoot({ source: 'backups-worker' }),
    BackupModule,
  ],
})
export class AppModule {}
