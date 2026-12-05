import { v } from 'convex/values';

import type { Doc } from '../_generated/dataModel';
import {
  internalMutation,
  mutation,
  query,
  type QueryCtx,
} from '../_generated/server';

import { assertJanktmSecret, janktmSecret } from './auth';
import {
  type BackupInput,
  type JobInput,
  toBackupInput,
  toJobInput,
} from './helpers';
import type { S3Location } from './validators';

/** Tasks janktm-service gets at once. */
const PENDING_BATCH = 50;

export type PendingTask =
  | {
      taskId: Doc<'albumTasks'>['_id'];
      kind: 'queue';
      /** Empty once there's nothing left to queue (it's done, or the item's gone). */
      toQueue: JobInput[];
      toBackup: BackupInput[];
    }
  | {
      taskId: Doc<'albumTasks'>['_id'];
      kind: 'delete';
      objects: S3Location[];
    };

/**
 * The oldest tasks' IDs (see `albumTasks`), for janktm-service to do. It subscribes, so this reruns
 * as tasks are added and done. Failed ones are left out, so they never hold up the rest.
 */
export const pending = query({
  args: { secret: janktmSecret },
  handler: async (ctx, { secret }) => {
    assertJanktmSecret(secret);
    const tasks = await ctx.db
      .query('albumTasks')
      .withIndex('by_failedAt', (q) => q.eq('failedAt', undefined))
      .take(PENDING_BATCH);
    return tasks.map((task) => task._id);
  },
});

/**
 * A task as it is now, or null once it's done (or failed). A `queue` task is read as its item is now, like
 * `addItem`'s retry: its job while that's still queued, and its backup until it's done.
 */
export const get = query({
  args: { secret: janktmSecret, taskId: v.string() },
  handler: async (
    ctx,
    { secret, taskId: rawId },
  ): Promise<PendingTask | null> => {
    assertJanktmSecret(secret);
    const taskId = ctx.db.normalizeId('albumTasks', rawId);
    const task = taskId && (await ctx.db.get('albumTasks', taskId));
    return task && task.failedAt === undefined
      ? await toPending(ctx, task)
      : null;
  },
});

/** Takes a task off once it's done. Doing so again is fine. */
export const done = mutation({
  args: { secret: janktmSecret, taskId: v.string() },
  handler: async (ctx, { secret, taskId: rawId }) => {
    assertJanktmSecret(secret);
    const taskId = ctx.db.normalizeId('albumTasks', rawId);
    const task = taskId && (await ctx.db.get('albumTasks', taskId));
    if (task) await ctx.db.delete('albumTasks', task._id);
  },
});

/**
 * Sets a task aside as failed: it's one that can never work (say, a delete of something tasks may
 * never delete), so it stays here to be looked into, out of `pending`'s way.
 */
export const fail = mutation({
  args: { secret: janktmSecret, taskId: v.string(), error: v.string() },
  handler: async (ctx, { secret, taskId: rawId, error }) => {
    assertJanktmSecret(secret);
    const taskId = ctx.db.normalizeId('albumTasks', rawId);
    const task = taskId && (await ctx.db.get('albumTasks', taskId));
    if (!task || task.failedAt !== undefined) return;
    await ctx.db.patch('albumTasks', task._id, {
      failedAt: Date.now(),
      error: error.slice(0, 4000),
    });
  },
});

/**
 * Puts failed tasks back to be done again, once whatever failed them is fixed, from the CLI:
 *
 *   nx convex convex-app -- run album/tasks:retryFailed
 *
 * Returns how many. Delete a task in the dashboard instead to drop it.
 */
export const retryFailed = internalMutation({
  args: {},
  handler: async (ctx) => {
    const failed = await ctx.db
      .query('albumTasks')
      .withIndex('by_failedAt', (q) => q.gt('failedAt', 0))
      .take(500);
    for (const task of failed) {
      await ctx.db.patch('albumTasks', task._id, {
        failedAt: undefined,
        error: undefined,
      });
    }
    return failed.length;
  },
});

async function toPending(
  ctx: QueryCtx,
  { _id: taskId, task }: Doc<'albumTasks'>,
): Promise<PendingTask> {
  if (task.kind === 'delete') {
    return { taskId, kind: 'delete', objects: task.objects };
  }
  const item = await ctx.db.get('albumItems', task.itemId);
  if (!item || item.status === 'duplicate') {
    return { taskId, kind: 'queue', toQueue: [], toBackup: [] };
  }
  return {
    taskId,
    kind: 'queue',
    toQueue: item.job?.state === 'queued' ? [toJobInput(item)] : [],
    toBackup: item.backup?.status !== 'done' ? [toBackupInput(item)] : [],
  };
}
