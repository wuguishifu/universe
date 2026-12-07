import { ConvexError, v } from 'convex/values';

import { internal } from '../_generated/api';
import { internalMutation } from '../_generated/server';
import { migrations } from '../migrations';

import { cutRow, medalRecordedAt } from './cutRows';
import { insertCuts, newCutVisibility, supersedeOtherCuts } from './cuts';
import { addToLibrary } from './libraryIndex';

/**
 * Moves the cuts clips list in `pipeline.cuts` into clipperCuts, then unsets the field. Their
 * thumbnails point where clipper-service would have put them; there's nothing there until one is
 * made. Safe to run again. Run it on every deployment before `pipeline.cuts` leaves the schema:
 *
 *   nx convex convex-app -- run migrations:run '{"fn": "clipper/migrations:moveCutsToTable"}'
 */
export const moveCutsToTable = migrations.define({
  table: 'clipperClips',
  migrateOne: async (ctx, clip) => {
    const { pipeline } = clip;
    if (pipeline?.cuts === undefined) return;
    const { cuts, ...rest } = pipeline;
    if (cuts.length > 0) {
      const visibility = await newCutVisibility(ctx, clip.userId);
      const job = { _id: pipeline.clipJobId, runId: pipeline.runId };
      await insertCuts(
        ctx,
        job._id,
        cuts.map((cut) =>
          cutRow({
            clip,
            job,
            index: cut.index,
            segment: {
              startSec: cut.startSec,
              endSec: cut.endSec,
              title: cut.title,
              category: cut.category,
              confidence: cut.confidence,
            },
            visibility,
            made: {
              file: {
                index: cut.index,
                bucket: cut.bucket,
                key: cut.key,
                sizeBytes: cut.sizeBytes,
                ...(cut.durationSec !== undefined && {
                  durationSec: cut.durationSec,
                }),
              },
            },
          }),
        ),
      );
    }
    return { pipeline: rest };
  },
});

/**
 * Puts every current cut in its owner's library index (libraryIndex.ts), which the clips site pages
 * through. Safe to run again. Run it on every deployment once the code that keeps the index up to
 * date is deployed, and before the clips site that reads it:
 *
 *   nx convex convex-app -- run migrations:run '{"fn": "clipper/migrations:indexLibraries"}'
 */
export const indexLibraries = migrations.define({
  table: 'clipperCuts',
  migrateOne: async (ctx, cut) => {
    await addToLibrary(ctx, cut);
  },
});

/**
 * Puts every current cut in the library's by-game and by-category trees too (libraryIndex.ts),
 * which the clips site's filters page through. indexLibraries does the same, but the migrations
 * component won't run a finished migration again, so deployments that ran it run this:
 *
 *   nx convex convex-app -- run migrations:run '{"fn": "clipper/migrations:indexLibraryFilters"}'
 */
export const indexLibraryFilters = migrations.define({
  table: 'clipperCuts',
  migrateOne: async (ctx, cut) => {
    await addToLibrary(ctx, cut);
  },
});

/** Clip jobs each cutsFromRun batch goes through. */
const RUN_BATCH_SIZE = 50;

/**
 * Makes cuts from the segments a run's clip jobs found, for a run from before the pipeline cut
 * anything. Their files go at the keys clipper-service would use in `bucket`, and are uploaded
 * separately; until then the cuts have no size and their files 404. Clips with no owner get
 * `ownerUserId`, and ones with no `recordedAt` get the time in their Medal file name, which is
 * what a user's cuts are listed by. A clip whose pipeline has since finished with another clip job keeps that one's
 * cuts; these are superseded. Goes through the run in batches, scheduling each next one, and is
 * safe to run again:
 *
 *   nx convex convex-app -- run clipper/migrations:cutsFromRun '{"runId": "…", "ownerUserId": "…", "bucket": "…"}'
 */
export const cutsFromRun = internalMutation({
  args: {
    runId: v.id('clipperRuns'),
    ownerUserId: v.id('users'),
    bucket: v.string(),
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, { runId, ownerUserId, bucket, cursor }) => {
    if (!(await ctx.db.get('users', ownerUserId))) {
      throw new ConvexError(`No user ${ownerUserId}`);
    }
    const page = await ctx.db
      .query('clipperClipJobs')
      .withIndex('by_run_state', (q) =>
        q.eq('runId', runId).eq('state', 'done'),
      )
      .paginate({ cursor: cursor ?? null, numItems: RUN_BATCH_SIZE });

    let cuts = 0;
    for (const job of page.page) {
      if (job.outcome?.status !== 'found') continue;
      const found = await ctx.db.get('clipperClips', job.clipId);
      if (!found) continue;
      const recordedAt =
        found.recordedAt ?? medalRecordedAt(found.originalPath);
      const patch = {
        ...(found.userId === undefined && { userId: ownerUserId }),
        ...(found.recordedAt === undefined &&
          recordedAt !== undefined && { recordedAt }),
      };
      const clip = { ...found, ...patch };
      if (Object.keys(patch).length > 0) {
        await ctx.db.patch('clipperClips', clip._id, patch);
      }
      const visibility = await newCutVisibility(ctx, clip.userId);
      cuts += await insertCuts(
        ctx,
        job._id,
        job.outcome.segments.map((segment, index) =>
          cutRow({ clip, job, index, segment, visibility, made: { bucket } }),
        ),
      );
      const { pipeline } = clip;
      if (
        pipeline &&
        pipeline.clipJobId !== job._id &&
        (pipeline.stage === 'ready' || pipeline.stage === 'nothing_found')
      ) {
        await supersedeOtherCuts(ctx, clip._id, pipeline.clipJobId);
      }
    }

    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.clipper.migrations.cutsFromRun, {
        runId,
        ownerUserId,
        bucket,
        cursor: page.continueCursor,
      });
    }
    return { clipJobs: page.page.length, cuts, done: page.isDone };
  },
});
