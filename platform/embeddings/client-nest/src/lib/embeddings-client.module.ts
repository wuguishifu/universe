import { BullModule, getQueueToken } from '@nestjs/bullmq';
import { DynamicModule, Module } from '@nestjs/common';
import type { Queue } from 'bullmq';

import { BullFlowModule, FlowClient } from '@libs/queue';
import {
  EMBEDDINGS_IMAGE_QUEUE_NAME,
  EMBEDDINGS_QUEUE_NAME,
  EMBEDDINGS_QUEUE_PREFIX,
} from '@platform/embeddings-contracts';

import { EmbeddingsClient } from './embeddings-client.service';

/**
 * Provides `EmbeddingsClient` app-wide. Also provides `FlowClient`, for flows with several
 * services' jobs.
 *
 * Needs the app's `BullRootModule`: the flow producer and the queue `embed()` adds to reuse its
 * Redis connection (flows only work when every queue in them is on the same Redis), and its prefix
 * is used for the app's own parent jobs.
 */
@Module({})
export class EmbeddingsClientModule {
  public static forRoot(): DynamicModule {
    return {
      module: EmbeddingsClientModule,
      global: true,
      imports: [
        BullFlowModule.forRoot(),
        // The workers' queues under the workers' prefix, rather than the app's.
        BullModule.registerQueue(
          {
            name: EMBEDDINGS_QUEUE_NAME,
            prefix: EMBEDDINGS_QUEUE_PREFIX,
          },
          {
            name: EMBEDDINGS_IMAGE_QUEUE_NAME,
            prefix: EMBEDDINGS_QUEUE_PREFIX,
          },
        ),
      ],
      providers: [
        {
          provide: EmbeddingsClient,
          inject: [
            FlowClient,
            getQueueToken(EMBEDDINGS_QUEUE_NAME),
            getQueueToken(EMBEDDINGS_IMAGE_QUEUE_NAME),
          ],
          useFactory: (flows: FlowClient, text: Queue, image: Queue) =>
            new EmbeddingsClient(flows, { text, image }),
        },
      ],
      exports: [EmbeddingsClient],
    };
  }
}
