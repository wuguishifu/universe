import { Module } from '@nestjs/common';

import { BullQueueModule } from '@libs/queue';
import { EMBEDDINGS_QUEUE_CONFIG } from '@platform/embeddings-contracts';

import { EmbedderService } from './embedder.service';
import { EmbeddingsProcessor } from './embeddings.processor';

@Module({
  imports: [BullQueueModule.register(EMBEDDINGS_QUEUE_CONFIG, 'embed')],
  providers: [EmbedderService, EmbeddingsProcessor],
})
export class EmbeddingsModule {}
