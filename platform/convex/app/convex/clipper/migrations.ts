import { migrations } from '../migrations';

import { newShapePatch } from './legacy';

/**
 * Gives every clip from before clips moved to `_id` identity its `legacy` and `proxy`, copied from
 * its old top-level fields, which stay until every reader has moved (see legacy.ts). Copies only:
 * safe to run while clipper-service and the scripts still use the old fields, and to run again.
 *
 *   nx convex convex-app -- run migrations:run '{"fn": "clipper/migrations:copyToNewShape"}'
 */
export const copyToNewShape = migrations.define({
  table: 'clipperClips',
  migrateOne: (_ctx, clip) => newShapePatch(clip),
});
