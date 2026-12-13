import { WorkerHost } from '@nestjs/bullmq';

import { UniverseProcessor } from '@libs/queue';

import { PHOTOS_LIBRARY_QUEUE_CONFIG, type PhotosLibraryJob } from '../queue';
import { ProcessingStore } from '../store/processing.store';

import { ProcessingService } from './processing.service';

/** Gives the selected items new jobs, a page at a time, and queues them. */
@UniverseProcessor(PHOTOS_LIBRARY_QUEUE_CONFIG, 'reprocess')
export class ReprocessProcessor extends WorkerHost {
  constructor(
    private readonly store: ProcessingStore,
    private readonly processing: ProcessingService,
  ) {
    super();
  }

  override async process(
    job: PhotosLibraryJob<'reprocess'>,
  ): Promise<{ queued: number }> {
    const { selector, derivatives } = job.data;
    let queued = 0;
    let after: string | null = null;
    do {
      const page = await this.store.requeue(selector, derivatives, after);
      queued += await this.processing.enqueue(page.toQueue);
      await job.updateProgress({ queued });
      after = page.next;
    } while (after);
    return { queued };
  }
}
