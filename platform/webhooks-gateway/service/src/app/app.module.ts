import { Module } from '@nestjs/common';

import { createOrpcModule } from '@libs/nest-orpc';
import { RedisCacheModule } from '@libs/nest-redis-cache';
import { BullRootModule } from '@libs/queue';

import { EnvironmentModule, EnvironmentService } from '../config/environment';
import { WEBHOOKS_GATEWAY_QUEUE_PREFIX } from '../config/queue';
import { RegistryModule } from '../modules/registry/registry.module';
import { WebhooksModule } from '../modules/webhooks/webhooks.module';

import { AppController } from './app.controller';

@Module({
  imports: [
    EnvironmentModule,
    createOrpcModule(),
    RedisCacheModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => ({
        url: env.environment.redisUrl,
      }),
    }),
    BullRootModule.forRootAsync({
      imports: [EnvironmentModule],
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => ({
        redisUrl: env.environment.redisUrl,
        prefix: WEBHOOKS_GATEWAY_QUEUE_PREFIX,
      }),
    }),
    RegistryModule,
    WebhooksModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
