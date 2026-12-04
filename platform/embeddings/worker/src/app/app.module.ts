import { Module } from '@nestjs/common';

import { S3Module } from '@libs/nest-s3';
import { BullRootModule } from '@libs/queue';
import { EMBEDDINGS_QUEUE_PREFIX } from '@platform/embeddings-contracts';

import {
  EnvironmentModule,
  EnvironmentService,
  readRole,
} from '../config/environment';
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
    // Unconfigured (null) for the text role, which never reads S3.
    S3Module.forRootAsync({
      imports: [EnvironmentModule],
      inject: [EnvironmentService],
      useFactory: (env: EnvironmentService) => env.environment.s3,
    }),
    EmbeddingsModule.forRole(readRole()),
  ],
})
export class AppModule {}
