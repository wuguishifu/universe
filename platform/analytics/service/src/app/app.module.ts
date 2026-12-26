import { Module } from '@nestjs/common';

import { createOrpcModule } from '@libs/nest-orpc';
import { UniverseDbModule } from '@libs/nest-universe-db';

import { EnvironmentModule, EnvironmentService } from '../config/environment';
import { TrackingModule } from '../modules/tracking/tracking.module';

import { AppController } from './app.controller';

@Module({
  imports: [
    EnvironmentModule,
    createOrpcModule(),
    TrackingModule,
    UniverseDbModule.forRootAsync({
      imports: [EnvironmentModule],
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => ({
        connectionString: env.environment.universeDbConnectionString,
      }),
    }),
  ],
  controllers: [AppController],
})
export class AppModule {}
