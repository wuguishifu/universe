import type { TimelineSquare } from '@libs/photos-library-client';

import { type Months, placesOf, type ShownMonth } from './layout';

/** The squares now in each month on screen that has loaded, newest first. */
export type LoadedMonths = ReadonlyMap<string, readonly TimelineSquare[]>;

/**
 * A month as it is now, for one that wasn't shown by its items. A list read before the last change
 * (`outdated`) stands in until it has been read again if it has as many, so that going back to a month
 * doesn't empty it; otherwise the squares wait.
 */
function showMonth(
  month: string,
  count: number,
  loaded: LoadedMonths,
  outdated: ReadonlySet<string>,
): ShownMonth {
  const ids = loaded.get(month);
  if (!ids) return { month, count };
  if (!outdated.has(month)) return { month, count: ids.length, ids };
  return ids.length === count
    ? { month, count, ids, outdated: true }
    : { month, count };
}

/**
 * A square of the app's own doesn't wait: it can hold items that were on screen until then, which would
 * seem to be gone, and it moves as what's in it changes.
 */
const isOther = ({ selectable }: TimelineSquare) => selectable === false;

/** Everything there is now. */
export function showAll(
  latest: Months,
  loaded: LoadedMonths,
  outdated: ReadonlySet<string>,
): ShownMonth[] {
  return latest.map(({ month, count }) =>
    showMonth(month, count, loaded, outdated),
  );
}

/** A range or a month that was selected: the months it's in, and its items. */
export type SelectedRange = {
  newest: string;
  oldest: string;
  ids: ReadonlySet<string>;
};

/**
 * With what was waiting in the range, so nothing's selected unseen. What else is waiting still does,
 * except in a month at either end that's off screen, which is shown as it is once it's back anyway.
 */
export function showSelected(
  shown: readonly ShownMonth[],
  latest: Months,
  loaded: LoadedMonths,
  outdated: ReadonlySet<string>,
  { newest, oldest, ids: selected }: SelectedRange,
): ShownMonth[] {
  const before = new Map(shown.map((was) => [was.month, was]));
  return latest.flatMap(({ month, count }) => {
    const was = before.get(month);
    if (month > newest || month < oldest) return was ? [was] : [];
    const now = loaded.get(month);
    if (!now || !was?.ids || was.outdated || outdated.has(month)) {
      return [showMonth(month, count, loaded, outdated)];
    }
    const places = placesOf(was.ids);
    const ids = now.filter(
      (square) =>
        places.has(square.id) || selected.has(square.id) || isOther(square),
    );
    return ids.length > 0 ? [{ month, count: ids.length, ids }] : [];
  });
}

/**
 * What to show once the list has changed: what's gone goes, but what's new waits (`countAdded`), since
 * it would move everything after it. A month that wasn't on screen is shown as it is by the time it
 * loads. The same array if nothing changes.
 */
export function keepUp(
  shown: ShownMonth[],
  latest: Months,
  loaded: LoadedMonths,
  outdated: ReadonlySet<string>,
  onScreen: ReadonlySet<string>,
): ShownMonth[] {
  // There's nothing to move.
  if (shown.length === 0) {
    return latest.length === 0 ? shown : showAll(latest, loaded, outdated);
  }
  const counts = new Map(latest.map(({ month, count }) => [month, count]));
  const next = shown
    .map((was) =>
      keepUpMonth(
        was,
        counts.get(was.month) ?? 0,
        loaded,
        outdated,
        onScreen.has(was.month),
      ),
    )
    .filter(({ count }) => count > 0);
  return next.length === shown.length &&
    next.every((now, i) => now === shown[i])
    ? shown
    : next;
}

/**
 * With the months that aren't shown but have squares of the app's own: those squares, since they don't
 * wait, and nothing else. Only for when `latest` has changed: until it has been read again, it can
 * still have a square that `keepUp` has just taken out. The same array if there are none.
 */
export function addOthers(shown: ShownMonth[], latest: Months): ShownMonth[] {
  const known = new Set(shown.map(({ month }) => month));
  const missing = latest.flatMap(({ month, others = [] }): ShownMonth[] =>
    known.has(month) || others.length === 0
      ? []
      : [
          {
            month,
            count: others.length,
            ids: others.map((id) => ({
              id,
              canDelete: false,
              selectable: false,
            })),
          },
        ],
  );
  return missing.length === 0
    ? shown
    : [...shown, ...missing].sort((a, b) => (a.month < b.month ? 1 : -1));
}

function keepUpMonth(
  was: ShownMonth,
  latestCount: number,
  loaded: LoadedMonths,
  outdated: ReadonlySet<string>,
  onScreen: boolean,
): ShownMonth {
  const { month, count, ids } = was;
  const now = loaded.get(month);
  if (now && (!ids || (was.outdated && !outdated.has(month)))) {
    const next = showMonth(month, latestCount, loaded, outdated);
    if (next.ids) return next;
  } else if (now && ids && !(outdated.has(month) && ids.every(isOther))) {
    // (`addOthers` can know of squares that an outdated list doesn't have yet.)
    if (ids === now) return was;
    const places = placesOf(ids);
    const next = now.filter(
      (square) => places.has(square.id) || isOther(square),
    );
    return next.length === ids.length &&
      next.every(({ id }, i) => id === ids[i]?.id)
      ? was
      : { ...was, count: next.length, ids: next };
  }
  if (ids && onScreen && latestCount > 0) return was;
  const left = Math.min(count, latestCount);
  return !ids && left === count ? was : { month, count: left };
}
