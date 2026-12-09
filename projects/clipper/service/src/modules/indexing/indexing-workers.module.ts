import { Module } from '@nestjs/common';

import { IndexingModule } from './indexing.module';
import { StoreEmbeddingProcessor } from './store-embedding.processor';
import { StoreTranscriptProcessor } from './store-transcript.processor';

/** Saves what indexing's transcription and embedding jobs return. */
@Module({
  imports: [IndexingModule],
  providers: [StoreTranscriptProcessor, StoreEmbeddingProcessor],
})
export class IndexingWorkersModule {}
