import { Module } from '@nestjs/common';

import { IndexingService } from './indexing.service';

/**
 * Queues cuts' indexing. Its workers are in `IndexingWorkersModule`, so scripts can queue without
 * running them.
 */
@Module({
  providers: [IndexingService],
  exports: [IndexingService],
})
export class IndexingModule {}
