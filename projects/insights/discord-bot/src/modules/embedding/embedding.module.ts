import { Module } from '@nestjs/common';

import { registerQueue } from '../../queues/queue';

import { EmbeddingQueueService } from './embedding-queue.service';
import { EmbeddingStoreService } from './embedding-store.service';
import { StoreEmbeddingsProcessor } from './store-embeddings.processor';
import { SweepService } from './sweep.service';

@Module({
  imports: [registerQueue('storeEmbeddings')],
  providers: [
    EmbeddingStoreService,
    EmbeddingQueueService,
    StoreEmbeddingsProcessor,
    SweepService,
  ],
  exports: [EmbeddingQueueService, SweepService],
})
export class EmbeddingModule {}
