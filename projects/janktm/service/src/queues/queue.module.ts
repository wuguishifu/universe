import { Module } from '@nestjs/common';

import { BullRootModule } from '@libs/queue';

import { EnvironmentModule, EnvironmentService } from '../config/environment';

/**
 * janktm-service's own BullMQ prefix: the photos library's queues have the same names in every
 * library, so the prefix keeps janktm's jobs apart from another library's in the shared Redis.
 */
export const JANKTM_QUEUE_PREFIX = 'janktm-service-queue';

@Module({
  imports: [
    BullRootModule.forRootAsync({
      imports: [EnvironmentModule],
      inject: [EnvironmentService],
      useFactory: (environmentService: EnvironmentService) => ({
        redisUrl: environmentService.environment.redisUrl,
        prefix: JANKTM_QUEUE_PREFIX,
      }),
    }),
  ],
})
export class QueueModule {}
