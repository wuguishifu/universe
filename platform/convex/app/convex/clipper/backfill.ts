import { paginationOptsValidator } from 'convex/server';
import { v } from 'convex/values';

import { mutation, query } from '../_generated/server';

import { assertClipperSecret, clipperSecret } from './auth';

/** Most cuts one `setCutFiles` saves. */
const MAX_CUT_FILES = 200;

/**
 * Fills in cuts whose files were made outside the pipeline (cutsFromRun's, for a run from before
 * the pipeline cut anything), once tools/scripts/clipper/backfill-cuts.mjs has uploaded them. A cut
 * without `sizeBytes` isn't listed as its clip's (toListedCut), and has no size to show.
 */

/**
 * A page of a run's cuts that have no files yet, oldest first: call it again with
 * `continueCursor` until `isDone`. A page can come back with fewer cuts than asked for (or none)
 * while there are more. `clipDurationSec` is the original's, which a cut's end is cut short by.
 */
export const cutsWithoutFiles = query({
  args: {
    secret: clipperSecret,
    runId: v.id('clipperRuns'),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { secret, runId, paginationOpts }) => {
    assertClipperSecret(secret);
    const page = await ctx.db.query('clipperCuts').paginate(paginationOpts);
    const cuts = page.page.filter(
      (cut) => cut.runId === runId && cut.sizeBytes === undefined,
    );
    return {
      cuts: await Promise.all(
        cuts.map(async (cut) => {
          const clip = await ctx.db.get('clipperClips', cut.clipId);
          return {
            cutId: cut._id,
            clipJobId: cut.clipJobId,
            index: cut.index,
            title: cut.title,
            game: cut.game ?? null,
            startSec: cut.startSec,
            endSec: cut.endSec,
            clipDurationSec: clip?.durationSec ?? null,
            video: cut.video,
            thumbnail: cut.thumbnail,
          };
        }),
      ),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/**
 * Saves what probing uploaded cuts found. Each is only saved for a cut that has no size yet, so a
 * rerun never changes one the pipeline made. Returns what was skipped, and why.
 */
export const setCutFiles = mutation({
  args: {
    secret: clipperSecret,
    files: v.array(
      v.object({
        cutId: v.string(),
        sizeBytes: v.number(),
        durationSec: v.number(),
        width: v.number(),
        height: v.number(),
      }),
    ),
  },
  handler: async (ctx, { secret, files }) => {
    assertClipperSecret(secret);
    if (files.length > MAX_CUT_FILES) {
      throw new Error(`At most ${MAX_CUT_FILES} cuts at once`);
    }
    let saved = 0;
    const skipped: { cutId: string; reason: 'not_found' | 'has_file' }[] = [];
    for (const { cutId: rawId, ...file } of files) {
      const cutId = ctx.db.normalizeId('clipperCuts', rawId);
      const cut = cutId && (await ctx.db.get('clipperCuts', cutId));
      if (!cut) {
        skipped.push({ cutId: rawId, reason: 'not_found' });
      } else if (cut.sizeBytes !== undefined) {
        skipped.push({ cutId: rawId, reason: 'has_file' });
      } else {
        await ctx.db.patch('clipperCuts', cut._id, file);
        saved++;
      }
    }
    return { saved, skipped };
  },
});
