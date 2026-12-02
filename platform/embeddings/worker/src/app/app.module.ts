import { Module } from '@nestjs/common';

import { BullRootModule } from '@libs/queue';
import { EMBEDDINGS_QUEUE_PREFIX } from '@platform/embeddings-contracts';

import { EnvironmentModule, EnvironmentService } from '../config/environment';
import { EmbeddingsModule } from '../modules/embeddings/embeddings.module';

@Module({
  imports: [
    EnvironmentModule,
    BullRootModule.forRootAsync({
      imports: [EnvironmentModule],
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => ({
        redisUrl: env.environment.redisUrl,
        prefix: EMBEDDINGS_QUEUE_PREFIX,
      }),
    }),
    EmbeddingsModule,
  ],
})
export class AppModule {}
