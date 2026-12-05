import { paginationOptsValidator } from 'convex/server';
import { ConvexError, v } from 'convex/values';

import { mutation, query } from '../_generated/server';

import { assertJanktmSecret, janktmSecret } from './auth';
import { type BackupInput, toBackupInput } from './helpers';

/** Most items `toRetryBackups` takes by ID at once. */
const MAX_RETRY_IDS = 500;

/**
 * How long a backup can stay `queued` before `toRetryBackups` counts it as stuck. Generous, so a
 * backup that's just slow (a big video, or a backlog) isn't queued a second time while it runs.
 */
const STUCK_AFTER_MS = 24 * 60 * 60 * 1000;

/** Saves where an item's backup went. A later backup of the same item replaces it. */
export const recordBackup = mutation({
  args: {
    secret: janktmSecret,
    itemId: v.string(),
    backup: v.object({
      bucket: v.string(),
      key: v.string(),
      versionId: v.union(v.string(), v.null()),
      checksumCrc64nvme: v.string(),
      sizeBytes: v.number(),
      storageClass: v.string(),
    }),
  },
  handler: async (ctx, { secret, itemId: rawId, backup }) => {
    assertJanktmSecret(secret);
    const itemId = ctx.db.normalizeId('albumItems', rawId);
    const item = itemId && (await ctx.db.get('albumItems', itemId));
    if (!item) return { applied: false };
    await ctx.db.patch('albumItems', item._id, {
      backup: { status: 'done', ...backup, backedUpAt: Date.now() },
    });
    return { applied: true };
  },
});

/** Records that an item's backup failed, unless one has succeeded meanwhile. */
export const failBackup = mutation({
  args: { secret: janktmSecret, itemId: v.string(), error: v.string() },
  handler: async (ctx, { secret, itemId: rawId, error }) => {
    assertJanktmSecret(secret);
    const itemId = ctx.db.normalizeId('albumItems', rawId);
    const item = itemId && (await ctx.db.get('albumItems', itemId));
    if (!item || item.backup?.status === 'done') return { applied: false };
    await ctx.db.patch('albumItems', item._id, {
      backup: {
        status: 'failed',
        error: error.slice(0, 4000),
        failedAt: Date.now(),
      },
    });
    return { applied: true };
  },
});

/**
 * Items whose backups to queue again: by `itemIds` (one call, whatever their backups' status), or
 * a page at a time (call it again with `continueCursor` until `isDone`) every `failed` one, or
 * every `stuck` one (`queued` for over a day: its backup was never queued, or never reported back).
 */
export const toRetryBackups = query({
  args: {
    secret: janktmSecret,
    selector: v.union(
      v.object({ itemIds: v.array(v.string()) }),
      v.object({ failed: v.literal(true) }),
      v.object({ stuck: v.literal(true) }),
    ),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { secret, selector, paginationOpts }) => {
    assertJanktmSecret(secret);

    if ('itemIds' in selector) {
      if (selector.itemIds.length > MAX_RETRY_IDS) {
        throw new ConvexError({ code: 'too_many_items' as const });
      }
      const toBackup: BackupInput[] = [];
      // Each item once: two flows for one item would share an idempotency key.
      for (const rawId of new Set(selector.itemIds)) {
        const id = ctx.db.normalizeId('albumItems', rawId);
        const item = id && (await ctx.db.get('albumItems', id));
        // Backed up only once it's taken for unique.
        if (item && item.status !== 'duplicate') {
          toBackup.push(toBackupInput(item));
        }
      }
      return { toBackup, isDone: true, continueCursor: '' };
    }

    const status = 'failed' in selector ? 'failed' : 'queued';
    const page = await ctx.db
      .query('albumItems')
      .withIndex('by_backup_status', (q) => q.eq('backup.status', status))
      .paginate(paginationOpts);
    const stuckBefore = Date.now() - STUCK_AFTER_MS;
    const items =
      status === 'failed'
        ? page.page
        : page.page.filter(
            (item) =>
              item.backup?.status === 'queued' &&
              item.backup.queuedAt < stuckBefore,
          );
    return {
      toBackup: items.map(toBackupInput),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});
