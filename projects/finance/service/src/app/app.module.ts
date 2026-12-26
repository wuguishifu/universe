import { Module } from '@nestjs/common';

import { ConvexAuthModule } from '@libs/nest-convex-auth';
import { baseEnvironmentSchema, readEnvironment } from '@libs/nest-core';
import { createOrpcModule } from '@libs/nest-orpc';
import { UniverseDbModule } from '@libs/nest-universe-db';
import {
  WebhooksGatewayClientModule,
  webhooksGatewayEnvironmentSchema,
} from '@platform/webhooks-gateway-client-nest';

import { EnvironmentModule, EnvironmentService } from '../config/environment';
import { CommonModule } from '../modules/common/common.module';
import { ItemsModule } from '../modules/items/items.module';
import { WebhooksModule } from '../modules/webhooks/webhooks.module';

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
    createOrpcModule(),
    UniverseDbModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => ({
        connectionString: env.environment.universeDbConnectionString,
      }),
    }),
    ConvexAuthModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: ({ environment }: EnvironmentService) => ({
        convexUrl: environment.convexUrl,
        convexSiteUrl: environment.convexSiteUrl,
        app: 'finance',
      }),
    }),
    CommonModule,
    ItemsModule,
    WebhooksModule,
    ...developmentImports,
  ],
  controllers: [AppController],
})
export class AppModule {}
