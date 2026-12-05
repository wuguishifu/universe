import type { FunctionReturnType } from 'convex/server';

import type { api } from '@platform/convex-contracts';

/** An item job as Convex hands it out to queue (album/helpers.ts's `JobInput`). */
export type JobInput = FunctionReturnType<
  typeof api.album.uploads.addItem
>['toQueue'][number];

/** An item's original to back up, as Convex hands it out (album/helpers.ts's `BackupInput`). */
export type BackupInput = FunctionReturnType<
  typeof api.album.uploads.addItem
>['toBackup'][number];

/** Mirrors album/validators.ts's `mediaInfo`. */
export type MediaInfo = JobInput['media'];
