import { TableAggregate } from '@convex-dev/aggregate';

import { components } from '../_generated/api';
import type { DataModel, Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';

// The clips site pages through a user's library by number, and Convex can't skip to the Nth row of
// an index. This keeps each user's current cuts, newest recording last, in a tree that can: it
// counts them and finds the Nth in O(log n). Every write that puts a cut in a library or takes one
// out has to call addToLibrary or removeFromLibrary. Only a cut's owner, `supersededAt` and
// `recordedAt` decide where it is, and only insertCuts and supersedeOtherCuts write those.

const libraryCuts = new TableAggregate<{
  Namespace: Id<'users'>;
  Key: string | null;
  DataModel: DataModel;
  TableName: 'clipperCuts';
}>(components.aggregate, {
  name: 'clipperLibrary',
  namespace: (cut) => {
    if (cut.userId === undefined) {
      throw new Error(`Cut ${cut._id} has no owner, so no library`);
    }
    return cut.userId;
  },
  // Convex orders null before every string, so cuts with no recording time sort oldest.
  sortKey: (cut) => cut.recordedAt ?? null,
});

/** Whether the cut is in its owner's library: it has an owner and hasn't been replaced. */
export function inLibrary(cut: Doc<'clipperCuts'>): boolean {
  return cut.userId !== undefined && cut.supersededAt === undefined;
}

/**
 * Puts the cut in its owner's library, if it belongs there. Does nothing for one already in it, so
 * the backfill and a retried write can both call it.
 */
export async function addToLibrary(
  ctx: MutationCtx,
  cut: Doc<'clipperCuts'>,
): Promise<void> {
  if (inLibrary(cut)) await libraryCuts.insertIfDoesNotExist(ctx, cut);
}

/**
 * Takes the cut out of its owner's library. Does nothing for one that isn't in it, such as a cut
 * from before the backfill.
 */
export async function removeFromLibrary(
  ctx: MutationCtx,
  cut: Doc<'clipperCuts'>,
): Promise<void> {
  if (cut.userId !== undefined) await libraryCuts.deleteIfExists(ctx, cut);
}

/**
 * One page of the user's library, newest recording first: how many cuts it has in all, and the IDs
 * of those on `page` (from 1). A page past the end has none.
 */
export async function libraryPage(
  ctx: QueryCtx,
  userId: Id<'users'>,
  page: number,
  pageSize: number,
): Promise<{ total: number; cutIds: Id<'clipperCuts'>[] }> {
  const total = await libraryCuts.count(ctx, { namespace: userId });
  const offset = (page - 1) * pageSize;
  if (offset >= total) return { total, cutIds: [] };
  const first = await libraryCuts.at(ctx, -1 - offset, { namespace: userId });
  const { page: items } = await libraryCuts.paginate(ctx, {
    namespace: userId,
    order: 'desc',
    pageSize,
    bounds: { upper: { key: first.key, id: first.id, inclusive: true } },
  });
  return { total, cutIds: items.map((item) => item.id) };
}
