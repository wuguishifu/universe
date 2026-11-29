import { v } from 'convex/values';

import type { Doc } from '../_generated/dataModel';
import { mutation, query, type QueryCtx } from '../_generated/server';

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
 * as tasks are added and done.
 */
export const pending = query({
  args: { secret: janktmSecret },
  handler: async (ctx, { secret }) => {
    assertJanktmSecret(secret);
    const tasks = await ctx.db.query('albumTasks').take(PENDING_BATCH);
    return tasks.map((task) => task._id);
  },
});

/**
 * A task as it is now, or null once it's done. A `queue` task is read as its item is now, like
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
    return task ? await toPending(ctx, task) : null;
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
