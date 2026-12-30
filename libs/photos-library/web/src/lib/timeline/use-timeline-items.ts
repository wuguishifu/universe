import { useQueries, useQueryClient } from '@tanstack/react-query';

import {
  type TimelineSource,
  useSigningWindow,
} from '@libs/photos-library-client';
import type {
  AlbumItemsPage,
  AlbumItemSummary,
  SelectableItem,
} from '@libs/photos-library-contracts';

import type { Months } from './layout';
import { placesOf, type ShownMonth } from './shown';

const PAGE_SIZE = 60;

/** Squares on screen: those from `start` up to `end`, counted in what's shown of the month. */
export type SquaresOnScreen = {
  month: string;
  start: number;
  end: number;
  /** Whether they've been there long enough to load. */
  settled: boolean;
};

/**
 * What's in the squares on screen. The service gives a month's items by page, and what's shown of a
 * month may be behind that (see `keepUp`), so a long month's IDs are read too, to know which page each
 * square is on. A short one is a single page, which has them all.
 */
export function useTimelineItems(
  source: TimelineSource,
  timeZone: string,
  {
    shown,
    latest,
    squares,
  }: {
    shown: readonly ShownMonth[];
    latest: Months;
    squares: readonly SquaresOnScreen[];
  },
) {
  const queryClient = useQueryClient();
  const signingWindow = useSigningWindow();

  // Whether each has settled. What's loaded already shows without waiting for that.
  const months = new Map<string, boolean>();
  for (const { month, settled } of squares) {
    months.set(month, settled || months.get(month) === true);
  }
  const long = latest.filter(
    ({ month, count }) => months.has(month) && count > PAGE_SIZE,
  );
  const idQueries = useQueries({
    queries: long.map(({ month }) => ({
      queryKey: [...source.itemsKey, 'ids', month, timeZone],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        source.ids({ month, timeZone }, signal),
      enabled: months.get(month),
    })),
  });
  const loaded = new Map<string, readonly SelectableItem[]>();
  long.forEach(({ month }, i) => {
    const ids = idQueries[i]?.data?.items;
    if (ids) loaded.set(month, ids);
  });

  const pages = new Map<
    string,
    { month: string; page: number; settled: boolean }
  >();
  const shownIds = new Map(shown.map(({ month, ids }) => [month, ids]));
  const isLong = new Set(long.map(({ month }) => month));
  for (const { month, start, end, settled } of squares) {
    const ids = shownIds.get(month);
    const now = loaded.get(month);
    const places = now && placesOf(now);
    for (let square = start; square < end; square++) {
      const id = ids?.[square]?.id;
      const place = id === undefined ? square : (places?.get(id) ?? square);
      const page = isLong.has(month) ? Math.floor(place / PAGE_SIZE) + 1 : 1;
      const key = `${month}/${page}`;
      const other = pages.get(key);
      pages.set(key, { month, page, settled: settled || !!other?.settled });
    }
  }
  const wanted = [...pages.values()];
  const pageQueries = useQueries({
    queries: wanted.map(({ month, page, settled }) => {
      const keyFor = (window: number) => [
        ...source.itemsKey,
        'page',
        month,
        timeZone,
        page,
        window,
      ];
      return {
        queryKey: keyFor(signingWindow),
        queryFn: ({ signal }: { signal: AbortSignal }) =>
          source.items({ month, timeZone, page, pageSize: PAGE_SIZE }, signal),
        enabled: settled,
        // Its URLs work for a while yet.
        placeholderData: () =>
          queryClient.getQueryData<AlbumItemsPage>(keyFor(signingWindow - 1)),
      };
    }),
  });

  const items = new Map<string, AlbumItemSummary>();
  wanted.forEach(({ month }, i) => {
    const page = pageQueries[i]?.data;
    if (!page) return;
    for (const item of page.items) items.set(item.id, item);
    if (page.pageCount <= 1 && !isLong.has(month)) {
      loaded.set(month, page.items);
    }
  });

  const failed = [...idQueries, ...pageQueries].filter(({ error }) => error);
  return {
    /** By ID, those that have loaded. */
    items,
    loaded,
    /** The months with any squares on screen. */
    onScreen: new Set(months.keys()),
    /** Loads what couldn't be again, or undefined if everything could. */
    retry:
      failed.length > 0
        ? () => failed.forEach((query) => void query.refetch())
        : undefined,
  };
}
