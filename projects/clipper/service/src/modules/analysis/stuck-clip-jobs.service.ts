import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';

import { ClipJobsStore } from '../../store/clip-jobs.store';

/**
 * Every few minutes, fails clip jobs whose worker stopped reporting on them, so their runs can
 * finish. Safe on every replica at once: each clip job is checked again under its lock.
 */
@Injectable()
export class StuckClipJobsService {
  private readonly logger = new Logger(StuckClipJobsService.name);

  constructor(private readonly clipJobs: ClipJobsStore) {}

  @Interval(5 * 60 * 1000)
  async failStuck(): Promise<void> {
    try {
      const failed = await this.clipJobs.failStuck();
      if (failed > 0) this.logger.warn(`Failed ${failed} stuck clip jobs`);
    } catch (error) {
      this.logger.error(
        `Couldn't fail stuck clip jobs: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
