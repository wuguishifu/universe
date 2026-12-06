import { migrations } from '../migrations';

import { dropOldFieldsPatch } from './legacy';

/**
 * Unsets the old top-level fields of clips from before clips moved to `_id` identity, copying them
 * into `legacy` and `proxy` first wherever that hadn't happened. Run both on every deployment
 * before the fields are dropped from the schema:
 *
 *   nx convex convex-app -- run migrations:run '{"fn": "clipper/migrations:dropOldClipFields", "next": ["clipper/migrations:dropClipJobSha256"]}'
 */
export const dropOldClipFields = migrations.define({
  table: 'clipperClips',
  migrateOne: (_ctx, clip) => {
    try {
      return dropOldFieldsPatch(clip);
    } catch (error) {
      // Stops the migration at this clip, to look at by hand.
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Clip ${clip._id}: ${message}`);
    }
  },
});

/** Unsets clip jobs' copy of their clip's SHA-256, which nothing reads. */
export const dropClipJobSha256 = migrations.define({
  table: 'clipperClipJobs',
  migrateOne: (_ctx, job) =>
    job.sha256 === undefined ? undefined : { sha256: undefined },
});
