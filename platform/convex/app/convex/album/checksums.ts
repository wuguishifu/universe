import { paginationOptsValidator } from 'convex/server';
import { v } from 'convex/values';

import { mutation, query } from '../_generated/server';

import { assertJanktmSecret, janktmSecret } from './auth';
import { isCrc64nvme } from './uploadRules';

/** Most checksums one `setChecksums` saves. */
const MAX_CHECKSUMS = 200;

/**
 * Backfills `checksumCrc64nvme` for items from before uploads were checksummed, so new uploads of
 * the same files are found to be duplicates (see tools/scripts/janktm-album/backfill-checksums.mjs).
 * Imported items' checksums come from their copies in the backup store; an uploaded item's backup
 * already recorded its own.
 */

/**
 * A page of items without a checksum, oldest first: call it again with `continueCursor` until
 * `isDone`. A page can come back with fewer items than asked for (or none) while there are more.
 * `backupChecksumCrc64nvme` is the item's recorded backup's, when that's of the same size.
 */
export const withoutChecksum = query({
  args: { secret: janktmSecret, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { secret, paginationOpts }) => {
    assertJanktmSecret(secret);
    const page = await ctx.db.query('albumItems').paginate(paginationOpts);
    return {
      items: page.page
        .filter((item) => item.checksumCrc64nvme === undefined)
        .map((item) => {
          const { backup, original } = item;
          const backedUp =
            backup?.status === 'done' &&
            backup.sizeBytes === original.sizeBytes;
          return {
            itemId: item._id,
            albumId: item.albumId,
            original: {
              bucket: original.bucket,
              key: original.key,
              sizeBytes: original.sizeBytes,
            },
            backupChecksumCrc64nvme: backedUp ? backup.checksumCrc64nvme : null,
          };
        }),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/**
 * Saves items' checksums. Each one is only saved for an item that has none yet and whose original
 * is `sizeBytes`, so a rerun never changes one, and one read off the wrong object is caught by its
 * size. Returns what was skipped, and why.
 */
export const setChecksums = mutation({
  args: {
    secret: janktmSecret,
    checksums: v.array(
      v.object({
        itemId: v.string(),
        checksumCrc64nvme: v.string(),
        sizeBytes: v.number(),
      }),
    ),
  },
  handler: async (ctx, { secret, checksums }) => {
    assertJanktmSecret(secret);
    if (checksums.length > MAX_CHECKSUMS) {
      throw new Error(`At most ${MAX_CHECKSUMS} checksums at once`);
    }
    let saved = 0;
    const skipped: {
      itemId: string;
      reason: 'not_found' | 'has_checksum' | 'size_mismatch' | 'bad_checksum';
    }[] = [];
    for (const { itemId: rawId, checksumCrc64nvme, sizeBytes } of checksums) {
      const itemId = ctx.db.normalizeId('albumItems', rawId);
      const item = itemId && (await ctx.db.get('albumItems', itemId));
      if (!item) {
        skipped.push({ itemId: rawId, reason: 'not_found' });
      } else if (item.checksumCrc64nvme !== undefined) {
        skipped.push({ itemId: rawId, reason: 'has_checksum' });
      } else if (item.original.sizeBytes !== sizeBytes) {
        skipped.push({ itemId: rawId, reason: 'size_mismatch' });
      } else if (!isCrc64nvme(checksumCrc64nvme)) {
        skipped.push({ itemId: rawId, reason: 'bad_checksum' });
      } else {
        await ctx.db.patch('albumItems', item._id, { checksumCrc64nvme });
        saved++;
      }
    }
    return { saved, skipped };
  },
});
