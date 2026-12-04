import { DynamicModule, Module } from '@nestjs/common';

import { BullQueueModule } from '@libs/queue';
import {
  EMBEDDINGS_QUEUE_CONFIG,
  type EmbeddingRole,
} from '@platform/embeddings-contracts';

import { EmbedderService } from './embedder.service';
import {
  ImageEmbeddingsProcessor,
  TextEmbeddingsProcessor,
} from './embeddings.processor';
import { ImageFilesService } from './image-files.service';

@Module({})
export class EmbeddingsModule {
  /** Takes jobs from `role`'s queue only. */
  public static forRole(role: EmbeddingRole): DynamicModule {
    return {
      module: EmbeddingsModule,
      imports: [BullQueueModule.register(EMBEDDINGS_QUEUE_CONFIG, role)],
      providers: [
        EmbedderService,
        ImageFilesService,
        role === 'image' ? ImageEmbeddingsProcessor : TextEmbeddingsProcessor,
      ],
    };
  }
}
