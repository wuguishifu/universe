import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';

import { UniverseDbModule } from '@libs/nest-universe-db';

import { EnvironmentModule, EnvironmentService } from '../config/environment';
import { CommonModule } from '../modules/common/common.module';
import { ItemsModule } from '../modules/items/items.module';

import { AppController } from './app.controller';

@Module({
  imports: [
    EnvironmentModule,
    ScheduleModule.forRoot(),
    UniverseDbModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => ({
        connectionString: env.environment.universeDbConnectionString,
      }),
    }),
    CommonModule,
    ItemsModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
