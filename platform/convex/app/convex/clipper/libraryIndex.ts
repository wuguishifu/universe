import {
  type Aggregate,
  type Bounds,
  type Key,
  TableAggregate,
} from '@convex-dev/aggregate';

import { components } from '../_generated/api';
import type { DataModel, Doc, Id } from '../_generated/dataModel';
import type { MutationCtx, QueryCtx } from '../_generated/server';

import { CUT_CATEGORIES } from './validators';

// The clips site pages through a user's library by number, and Convex can't skip to the Nth row of
// an index. These trees can: each keeps a user's current cuts in order, counts them and finds the
// Nth in O(log n). There's one per way the site can narrow the library (by game, by category, by
// both), since a tree only counts a range of its own order, and the cuts of one game have to be
// together in it, by recording time. Every write that puts a cut in a library or takes one out has
// to call addToLibrary or removeFromLibrary. Only a cut's owner, `supersededAt`, `recordedAt`,
// `game` and `category` decide where it is, and only insertCuts and supersedeOtherCuts write those.
//
// Convex orders null before every string, so cuts with no recording time sort oldest, and cuts
// with no game come before every game.

type CutTree<K extends Key> = TableAggregate<{
  Namespace: Id<'users'>;
  Key: K;
  DataModel: DataModel;
  TableName: 'clipperCuts';
}>;

function owner(cut: Doc<'clipperCuts'>): Id<'users'> {
  if (cut.userId === undefined) {
    throw new Error(`Cut ${cut._id} has no owner, so no library`);
  }
  return cut.userId;
}

const libraryCuts: CutTree<string | null> = new TableAggregate(
  components.aggregate,
  {
    name: 'clipperLibrary',
    namespace: owner,
    sortKey: (cut) => cut.recordedAt ?? null,
  },
);

const libraryByGame: CutTree<[string | null, string | null]> =
  new TableAggregate(components.aggregate, {
    name: 'clipperLibraryByGame',
    namespace: owner,
    sortKey: (cut) => [cut.game ?? null, cut.recordedAt ?? null],
  });

const libraryByCategory: CutTree<[string, string | null]> = new TableAggregate(
  components.aggregate,
  {
    name: 'clipperLibraryByCategory',
    namespace: owner,
    sortKey: (cut) => [cut.category, cut.recordedAt ?? null],
  },
);

const libraryByGameCategory: CutTree<[string | null, string, string | null]> =
  new TableAggregate(components.aggregate, {
    name: 'clipperLibraryByGameCategory',
    namespace: owner,
    sortKey: (cut) => [cut.game ?? null, cut.category, cut.recordedAt ?? null],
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
  if (!inLibrary(cut)) return;
  await libraryCuts.insertIfDoesNotExist(ctx, cut);
  await libraryByGame.insertIfDoesNotExist(ctx, cut);
  await libraryByCategory.insertIfDoesNotExist(ctx, cut);
  await libraryByGameCategory.insertIfDoesNotExist(ctx, cut);
}

/**
 * Takes the cut out of its owner's library. Does nothing for one that isn't in it, such as a cut
 * from before the backfill.
 */
export async function removeFromLibrary(
  ctx: MutationCtx,
  cut: Doc<'clipperCuts'>,
): Promise<void> {
  if (cut.userId === undefined) return;
  await libraryCuts.deleteIfExists(ctx, cut);
  await libraryByGame.deleteIfExists(ctx, cut);
  await libraryByCategory.deleteIfExists(ctx, cut);
  await libraryByGameCategory.deleteIfExists(ctx, cut);
}

/** Which of the library to page through: one game's cuts, one category's, or both at once. */
export type LibraryFilter = { game?: string; category?: string };

/** By recording time: `desc` is newest first. */
export type LibraryOrder = 'asc' | 'desc';

/**
 * One page of the user's library, or of the part `filter` picks: how many cuts that has in all, and
 * the IDs of those on `page` (from 1), in `order`. A page past the end has none.
 */
export async function libraryPage(
  ctx: QueryCtx,
  userId: Id<'users'>,
  {
    filter,
    order,
    page,
    pageSize,
  }: {
    filter: LibraryFilter;
    order: LibraryOrder;
    page: number;
    pageSize: number;
  },
): Promise<{ total: number; cutIds: Id<'clipperCuts'>[] }> {
  const { game, category } = filter;
  const range = { userId, order, page, pageSize };
  if (game !== undefined && category !== undefined) {
    return await pageOf(ctx, libraryByGameCategory, range, {
      prefix: [game, category],
    });
  }
  if (game !== undefined) {
    return await pageOf(ctx, libraryByGame, range, { prefix: [game] });
  }
  if (category !== undefined) {
    return await pageOf(ctx, libraryByCategory, range, { prefix: [category] });
  }
  return await pageOf(ctx, libraryCuts, range, undefined);
}

async function pageOf<K extends Key>(
  ctx: QueryCtx,
  tree: Aggregate<K, Id<'clipperCuts'>, Id<'users'>>,
  {
    userId,
    order,
    page,
    pageSize,
  }: {
    userId: Id<'users'>;
    order: LibraryOrder;
    page: number;
    pageSize: number;
  },
  bounds: Bounds<K, Id<'clipperCuts'>> | undefined,
): Promise<{ total: number; cutIds: Id<'clipperCuts'>[] }> {
  const namespace = userId;
  const total = await tree.count(ctx, { namespace, bounds });
  const offset = (page - 1) * pageSize;
  if (offset >= total) return { total, cutIds: [] };
  const end = Math.min(offset + pageSize, total) - 1;
  // A tree counts from its smallest key, the oldest recording, so newest first counts back from
  // the end. A range can't be both a prefix and a side, so the page's first and last cuts bound it.
  const [from, to] =
    order === 'asc' ? [offset, end] : [total - 1 - end, total - 1 - offset];
  const [lower, upper] = await tree.atBatch(ctx, [
    { namespace, offset: from, bounds },
    { namespace, offset: to, bounds },
  ]);
  if (!lower || !upper) throw new Error('The library changed while paging');
  const { page: items } = await tree.paginate(ctx, {
    namespace,
    order,
    pageSize,
    bounds: {
      lower: { key: lower.key, id: lower.id, inclusive: true },
      upper: { key: upper.key, id: upper.id, inclusive: true },
    },
  });
  return { total, cutIds: items.map((item) => item.id) };
}

/** Past this many games, the filter lists only the first, by name. */
const MAX_FACET_GAMES = 200;

/**
 * What the library can be narrowed to: every game the user has cuts of, by name, and every
 * category they have cuts in. Each count is of that game's (or category's) cuts that also match
 * the other filter, so a game with none in the chosen category counts 0. Cuts with no game aren't
 * listed under any game.
 */
export async function libraryFacets(
  ctx: QueryCtx,
  userId: Id<'users'>,
  filter: LibraryFilter,
): Promise<{
  games: { game: string; count: number }[];
  categories: { category: string; count: number }[];
}> {
  const namespace = userId;

  // Convex has no DISTINCT. Step through the by-game tree a game at a time instead: the cut at
  // `offset` names the next game, and that game's count is how far to skip.
  const games: { game: string; count: number }[] = [];
  const total = await libraryByGame.count(ctx, { namespace });
  let offset = 0;
  while (offset < total && games.length < MAX_FACET_GAMES) {
    const {
      key: [game],
    } = await libraryByGame.at(ctx, offset, { namespace });
    const count = await libraryByGame.count(ctx, {
      namespace,
      bounds: { prefix: [game] },
    });
    if (game !== null) games.push({ game, count });
    offset += count;
  }
  if (filter.category !== undefined) {
    const { category } = filter;
    const counts = await libraryByGameCategory.countBatch(
      ctx,
      games.map(({ game }) => ({
        namespace,
        bounds: { prefix: [game, category] },
      })),
    );
    games.forEach((entry, i) => (entry.count = counts[i] ?? 0));
  }

  // Every category the user has cuts in, counted within the chosen game.
  const { game } = filter;
  const overall = await libraryByCategory.countBatch(
    ctx,
    CUT_CATEGORIES.map((category) => ({
      namespace,
      bounds: { prefix: [category] },
    })),
  );
  const scoped =
    game === undefined
      ? overall
      : await libraryByGameCategory.countBatch(
          ctx,
          CUT_CATEGORIES.map((category) => ({
            namespace,
            bounds: { prefix: [game, category] },
          })),
        );
  const categories = CUT_CATEGORIES.flatMap((category, i) =>
    (overall[i] ?? 0) > 0 ? [{ category, count: scoped[i] ?? 0 }] : [],
  );
  return { games, categories };
}
