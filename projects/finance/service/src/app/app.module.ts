import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';

import { baseEnvironmentSchema, readEnvironment } from '@libs/nest-core';
import { UniverseDbModule } from '@libs/nest-universe-db';
import {
  WebhooksGatewayClientModule,
  webhooksGatewayEnvironmentSchema,
} from '@platform/webhooks-gateway-client-nest';

import { EnvironmentModule, EnvironmentService } from '../config/environment';
import { CommonModule } from '../modules/common/common.module';
import { ItemsModule } from '../modules/items/items.module';

import { AppController } from './app.controller';

const { environment } = readEnvironment(
  baseEnvironmentSchema.pick({ environment: true }),
);

/** In development, webhooks reach this instance through webhooks-gateway-service. */
const developmentImports =
  environment === 'development'
    ? [
        WebhooksGatewayClientModule.forRoot({
          serviceName: 'finance-service',
          ...readEnvironment(webhooksGatewayEnvironmentSchema),
        }),
      ]
    : [];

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
    ...developmentImports,
  ],
  controllers: [AppController],
})
export class AppModule {}
