import { Global, Module } from '@nestjs/common';

import { ClipJobsStore } from './clip-jobs.store';
import { ClipsStore } from './clips.store';
import { CutBackupsStore } from './cut-backups.store';
import { CutsStore } from './cuts.store';
import { DescriptionsStore } from './descriptions.store';
import { OriginalsStore } from './originals.store';
import { PipelineStore } from './pipeline.store';
import { RunsStore } from './runs.store';
import { SettingsStore } from './settings.store';

/** Clipper's tables (the `clipper` Postgres schema, @projects/clipper-db-schema). */
@Global()
@Module({
  providers: [
    ClipsStore,
    PipelineStore,
    ClipJobsStore,
    RunsStore,
    SettingsStore,
    CutsStore,
    CutBackupsStore,
    DescriptionsStore,
    OriginalsStore,
  ],
  exports: [
    ClipsStore,
    PipelineStore,
    ClipJobsStore,
    RunsStore,
    SettingsStore,
    CutsStore,
    CutBackupsStore,
    DescriptionsStore,
    OriginalsStore,
  ],
})
export class StoreModule {}
