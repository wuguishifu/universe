import { Module } from '@nestjs/common';

import { registerQueue } from '../../queues/queue';

import { EmbeddingQueueService } from './embedding-queue.service';
import { EmbeddingStoreService } from './embedding-store.service';
import { ImageEmbeddingStoreService } from './image-embedding-store.service';
import { StoreEmbeddingsProcessor } from './store-embeddings.processor';
import { SweepService } from './sweep.service';
import { WindowEmbeddingStoreService } from './window-embedding-store.service';

@Module({
  imports: [registerQueue('storeEmbeddings')],
  providers: [
    EmbeddingStoreService,
    WindowEmbeddingStoreService,
    ImageEmbeddingStoreService,
    EmbeddingQueueService,
    StoreEmbeddingsProcessor,
    SweepService,
  ],
  exports: [EmbeddingQueueService, SweepService],
})
export class EmbeddingModule {}
