import { migrations } from '../migrations';

import { newShapePatch } from './legacy';

/**
 * Gives every clip from before clips moved to `_id` identity its `legacy` and `proxy`, copied from
 * its old top-level fields, which nothing reads any more but stay until they're dropped. Copies
 * only, so it's safe to run again. Must have run on a deployment before the code that reads
 * `proxy` is deployed to it.
 *
 *   nx convex convex-app -- run migrations:run '{"fn": "clipper/migrations:copyToNewShape"}'
 */
export const copyToNewShape = migrations.define({
  table: 'clipperClips',
  migrateOne: (_ctx, clip) => newShapePatch(clip),
});
