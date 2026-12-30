import type { SelectableItem } from '@libs/photos-library-contracts';

import { type Months, placesOf, type ShownMonth } from './layout';

/** The items now in each month on screen that has loaded, newest first. */
export type LoadedMonths = ReadonlyMap<string, readonly SelectableItem[]>;

/**
 * Those of `loaded` to start showing a month from. One read before the list last changed may be missing
 * what's new, which would then wait although the month has only just come on screen. If it has as many
 * as there are now, it's taken as it is, so that going back to a month doesn't empty it.
 */
export function upToDate(
  loaded: LoadedMonths,
  outdated: ReadonlySet<string>,
  latest: Months,
): LoadedMonths {
  const counts = new Map(latest.map(({ month, count }) => [month, count]));
  return new Map(
    [...loaded].filter(
      ([month, ids]) =>
        !outdated.has(month) || ids.length === counts.get(month),
    ),
  );
}

/** Everything there is now, with `loaded` as `upToDate` gives it. */
export function showAll(latest: Months, loaded: LoadedMonths): ShownMonth[] {
  return latest.map(({ month, count }) => {
    const ids = loaded.get(month);
    return ids ? { month, count: ids.length, ids } : { month, count };
  });
}

/** A range or a month that was selected: the months it's in, and its items. */
export type SelectedRange = {
  newest: string;
  oldest: string;
  ids: ReadonlySet<string>;
};

/**
 * With what was waiting in the range (and `loaded` as `upToDate` gives it), so nothing's selected unseen. What else is waiting still does,
 * except in a month at either end that's off screen, which is shown as it is once it's back anyway.
 */
export function showSelected(
  shown: readonly ShownMonth[],
  latest: Months,
  loaded: LoadedMonths,
  { newest, oldest, ids: selected }: SelectedRange,
): ShownMonth[] {
  const before = new Map(shown.map((was) => [was.month, was]));
  return latest.flatMap(({ month, count }) => {
    const was = before.get(month);
    if (month > newest || month < oldest) return was ? [was] : [];
    const now = loaded.get(month);
    if (!now) return [{ month, count }];
    const places = was?.ids && placesOf(was.ids);
    const ids = places
      ? now.filter(({ id }) => places.has(id) || selected.has(id))
      : now;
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
  onScreen: ReadonlySet<string>,
  /** `loaded`, by `upToDate`. */
  current: LoadedMonths = loaded,
): ShownMonth[] {
  // There's nothing to move.
  if (shown.length === 0) {
    return latest.length === 0 ? shown : showAll(latest, current);
  }
  const counts = new Map(latest.map(({ month, count }) => [month, count]));
  const next = shown
    .map((was) =>
      keepUpMonth(
        was,
        counts.get(was.month) ?? 0,
        // One that isn't shown by its items yet starts from what's current.
        (was.ids ? loaded : current).get(was.month),
        onScreen.has(was.month),
      ),
    )
    .filter(({ count }) => count > 0);
  return next.length === shown.length &&
    next.every((now, i) => now === shown[i])
    ? shown
    : next;
}

function keepUpMonth(
  was: ShownMonth,
  latestCount: number,
  loaded: readonly SelectableItem[] | undefined,
  onScreen: boolean,
): ShownMonth {
  const { month, count, ids } = was;
  if (loaded) {
    if (ids === loaded) return was;
    if (!ids) return { month, count: loaded.length, ids: loaded };
    const places = placesOf(loaded);
    const left = ids.filter(({ id }) => places.has(id));
    return left.length === ids.length
      ? was
      : { month, count: left.length, ids: left };
  }
  if (ids && onScreen && latestCount > 0) return was;
  const left = Math.min(count, latestCount);
  return !ids && left === count ? was : { month, count: left };
}
