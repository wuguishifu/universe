import type { LibraryFilters } from '@projects/clipper-contracts';

import type { ValidLibraryView } from '../library/view';
import type { TimelineCut } from '../originals/view';
import type { LocalCut } from '../providers/clipper-local-provider';

/**
 * The cuts on the device that match `view`, of its game and category, on any page. A search
 * matches none: the device's cuts aren't indexed. Nor does what's new: they're all made by hand.
 */
export function localCutsMatching(
  cuts: LocalCut[],
  view: ValidLibraryView,
): LocalCut[] {
  if (view.q !== undefined || view.isNew) return [];
  return cuts.filter(
    (cut) =>
      (view.game === undefined || cut.game === view.game) &&
      (view.category === undefined || cut.category === view.category),
  );
}

/** The cuts on the device that `view` shows: the ones it matches, on its first page. */
export function localCutsFor(
  cuts: LocalCut[],
  view: ValidLibraryView,
): LocalCut[] {
  if (view.page !== 1) return [];
  const shown = localCutsMatching(cuts, view);
  // Newest first, as they come.
  return view.order === 'asc' ? shown.reverse() : shown;
}

/**
 * The service's filters with the cuts on the device counted in: each game's count is of the cuts
 * in the view's category, and each category's of the cuts of its game, as the service counts.
 */
export function withLocalCounts(
  filters: LibraryFilters | null,
  cuts: LocalCut[],
  view: ValidLibraryView,
): LibraryFilters | null {
  if (cuts.length === 0 || view.isNew) return filters;
  const games = (filters?.games ?? []).map((g) => ({ ...g }));
  const categories = (filters?.categories ?? []).map((c) => ({ ...c }));
  for (const cut of cuts) {
    if (
      cut.game !== null &&
      (view.category === undefined || cut.category === view.category)
    ) {
      const game = games.find((g) => g.game === cut.game);
      if (game) game.count += 1;
      else games.push({ game: cut.game, count: 1 });
    }
    if (view.game === undefined || cut.game === view.game) {
      const category = categories.find((c) => c.category === cut.category);
      if (category) category.count += 1;
      else categories.push({ category: cut.category, count: 1 });
    }
  }
  return { games, categories };
}

/** The cuts made on the device of the recording `originalId`, as its timeline draws them, in order. */
export function localCutsOf(
  cuts: LocalCut[],
  originalId: string,
): TimelineCut[] {
  return cuts
    .filter((cut) => cut.originalId === originalId)
    .map(({ id, title, startSec, endSec }) => ({ id, title, startSec, endSec }))
    .sort((a, b) => a.startSec - b.startSec);
}
