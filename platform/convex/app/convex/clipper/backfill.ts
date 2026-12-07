import { paginationOptsValidator } from 'convex/server';
import { v } from 'convex/values';

import { mutation, query } from '../_generated/server';

import { assertClipperSecret, clipperSecret } from './auth';
import { cutKeys } from './cutRows';
import { cutEmbed, cutVisibility } from './validators';

/** Most cuts one `setCutFiles` saves. */
const MAX_CUT_FILES = 200;

/**
 * Fills in cuts whose files were made outside the pipeline (cutsFromRun's, for a run from before
 * the pipeline cut anything), once tools/scripts/clipper/backfill-cuts.mjs has uploaded them. A cut
 * without `sizeBytes` isn't listed as its clip's (toListedCut), and has no size to show; one
 * without an `embed` has link previews play the full cut.
 */

/**
 * A page of a run's cuts that have no files or no embed yet, oldest first: call it again with
 * `continueCursor` until `isDone`. A page can come back with fewer cuts than asked for (or none)
 * while there are more. `clipDurationSec` is the original's, which a cut's end is cut short by.
 * `hasFile` says whether the cut's video and thumbnail are already saved; `embed` is where its
 * embed goes.
 */
export const cutsToBackfill = query({
  args: {
    secret: clipperSecret,
    runId: v.id('clipperRuns'),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, { secret, runId, paginationOpts }) => {
    assertClipperSecret(secret);
    const page = await ctx.db.query('clipperCuts').paginate(paginationOpts);
    const cuts = page.page.filter(
      (cut) =>
        cut.runId === runId &&
        (cut.sizeBytes === undefined || cut.embed === undefined),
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
            hasFile: cut.sizeBytes !== undefined,
            hasEmbed: cut.embed !== undefined,
            video: cut.video,
            thumbnail: cut.thumbnail,
            embed: {
              bucket: cut.video.bucket,
              key: cutKeys(cut.clipId, cut.runId, cut.index).embed,
            },
          };
        }),
      ),
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/**
 * Saves what probing uploaded cuts and embeds found. A cut's `video` is only saved if it has no
 * size yet, and its `embed` only if it has none, so a rerun never changes what the pipeline made.
 * With `visibility`, each cut is also made that, unless its owner has set its visibility themselves
 * (a `visibilityVersion` above 0); a change moves the version on, as `library.setVisibility` does.
 * Returns what was skipped, and why: `has_file` when the cut already had everything sent for it.
 */
export const setCutFiles = mutation({
  args: {
    secret: clipperSecret,
    files: v.array(
      v.object({
        cutId: v.string(),
        video: v.optional(
          v.object({
            sizeBytes: v.number(),
            durationSec: v.number(),
            width: v.number(),
            height: v.number(),
          }),
        ),
        embed: v.optional(cutEmbed),
      }),
    ),
    visibility: v.optional(cutVisibility),
  },
  handler: async (ctx, { secret, files, visibility }) => {
    assertClipperSecret(secret);
    if (files.length > MAX_CUT_FILES) {
      throw new Error(`At most ${MAX_CUT_FILES} cuts at once`);
    }
    let saved = 0;
    let visibilityChanged = 0;
    const skipped: { cutId: string; reason: 'not_found' | 'has_file' }[] = [];
    for (const { cutId: rawId, video, embed } of files) {
      const cutId = ctx.db.normalizeId('clipperCuts', rawId);
      const cut = cutId && (await ctx.db.get('clipperCuts', cutId));
      if (!cut) {
        skipped.push({ cutId: rawId, reason: 'not_found' });
        continue;
      }
      const patch = {
        ...(video && cut.sizeBytes === undefined && video),
        ...(embed && cut.embed === undefined && { embed }),
      };
      const changesVisibility =
        visibility !== undefined &&
        cut.visibilityVersion === 0 &&
        cut.visibility !== visibility;
      if (Object.keys(patch).length === 0) {
        skipped.push({ cutId: rawId, reason: 'has_file' });
      } else {
        saved++;
      }
      if (changesVisibility) visibilityChanged++;
      if (Object.keys(patch).length > 0 || changesVisibility) {
        await ctx.db.patch('clipperCuts', cut._id, {
          ...patch,
          ...(changesVisibility && {
            visibility,
            visibilityVersion: cut.visibilityVersion + 1,
          }),
        });
      }
    }
    return { saved, visibilityChanged, skipped };
  },
});
