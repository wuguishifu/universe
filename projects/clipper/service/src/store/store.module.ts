import { Global, Module } from '@nestjs/common';

import { ClipJobsStore } from './clip-jobs.store';
import { ClipsStore } from './clips.store';
import { CutsStore } from './cuts.store';
import { PipelineStore } from './pipeline.store';
import { RunsStore } from './runs.store';

/** Clipper's tables (the `clipper` Postgres schema, @projects/clipper-db-schema). */
@Global()
@Module({
  providers: [ClipsStore, PipelineStore, ClipJobsStore, RunsStore, CutsStore],
  exports: [ClipsStore, PipelineStore, ClipJobsStore, RunsStore, CutsStore],
})
export class StoreModule {}
