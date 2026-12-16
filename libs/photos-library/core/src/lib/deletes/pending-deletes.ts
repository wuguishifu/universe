// Only type imports and Node's own modules, so the spec can run this file on Node's type stripping.
import { createHash } from 'node:crypto';

import type { S3Location } from '../common/album-types';

/** An object to put in `pending_deletes`. */
export type PendingDelete = S3Location & {
  /** The item whose queued backup still has to read it: it's kept until that's over. */
  backupItemId: string | null;
};

/** An item's files: its original, a Live Photo's video, and what was generated from them. */
export type ItemFiles = {
  id: string;
  original: S3Location;
  motion: S3Location | null;
  derivatives: S3Location[];
  /** Whether its backup is queued, and so still has to read the original (and only that). */
  backupQueued: boolean;
};

/** What goes when the item does. */
export function filesToDelete({
  id,
  original,
  motion,
  derivatives,
  backupQueued,
}: ItemFiles): PendingDelete[] {
  return [
    { ...original, backupItemId: backupQueued ? id : null },
    ...[...(motion ? [motion] : []), ...derivatives].map((object) => ({
      ...object,
      backupItemId: null,
    })),
  ];
}

/**
 * The ID of an object's delete job: the same for the same object, so queueing it again is a no-op
 * while its job is around. Hashed, since a key can hold what a BullMQ ID can't (`:`).
 */
export function deleteJobId({ bucket, key }: S3Location): string {
  const hash = createHash('sha256').update(JSON.stringify([bucket, key]));
  return `delete-${hash.digest('hex')}`;
}
