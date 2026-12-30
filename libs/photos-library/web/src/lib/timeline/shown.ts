import type { SelectableItem } from '@libs/photos-library-contracts';

import type { Months } from './layout';

/**
 * What the grid shows of a month. While it's on screen that's exactly which items, so that it stays
 * the same as others arrive; otherwise only how many.
 */
export type ShownMonth = {
  month: string;
  count: number;
  ids?: readonly SelectableItem[];
};

/** The items now in each month on screen that has loaded, newest first. */
export type LoadedMonths = ReadonlyMap<string, readonly SelectableItem[]>;

/** Everything there is now. */
export function showAll(latest: Months, loaded: LoadedMonths): ShownMonth[] {
  return latest.map(({ month, count }) => {
    const ids = loaded.get(month);
    return ids ? { month, count: ids.length, ids } : { month, count };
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
): ShownMonth[] {
  // There's nothing to move.
  if (shown.length === 0) {
    return latest.length === 0 ? shown : showAll(latest, loaded);
  }
  const counts = new Map(latest.map(({ month, count }) => [month, count]));
  const next = shown
    .map((was) =>
      keepUpMonth(
        was,
        counts.get(was.month) ?? 0,
        loaded.get(was.month),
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

const places = new WeakMap<
  readonly SelectableItem[],
  ReadonlyMap<string, number>
>();

/** Where each item is in the list. Worked out once for each list: this is asked on every scroll. */
export function placesOf(
  items: readonly SelectableItem[],
): ReadonlyMap<string, number> {
  let found = places.get(items);
  if (!found) {
    found = new Map(items.map(({ id }, i) => [id, i]));
    places.set(items, found);
  }
  return found;
}
