import {
  type QueryKey,
  queryOptions,
  useQueries,
  useQueryClient,
} from '@tanstack/react-query';
import { useEffect } from 'react';

import { useSigningWindow } from '../use-signing-window';

import { type Months, placesOf, type ShownMonth } from './layout';
import { contentsOf, type SquareContents, squaresOf } from './page';
import type { TimelinePage, TimelineSource, TimelineSquare } from './source';

const PAGE_SIZE = 60;

/** Which squares a month has. */
export function monthIdsQuery(
  source: Pick<TimelineSource, 'itemsKey' | 'ids'>,
  month: string,
  timeZone: string,
) {
  return queryOptions({
    queryKey: [...source.itemsKey, 'ids', month, timeZone],
    queryFn: ({ signal }) => source.ids({ month, timeZone }, signal),
  });
}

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
export function useTimelineItems<Other extends { id: string }>(
  source: TimelineSource<Other>,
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
      ...monthIdsQuery(source, month, timeZone),
      enabled: months.get(month),
    })),
  });
  const loaded = new Map<string, readonly TimelineSquare[]>();
  // Kept from before the list changed. A month that hasn't settled isn't being read again yet.
  const outdated = new Set<string>();
  const isOutdated = (queryKey: QueryKey) =>
    queryClient.getQueryState(queryKey)?.isInvalidated === true;
  long.forEach(({ month }, i) => {
    const query = idQueries[i];
    if (!query?.data) return;
    loaded.set(month, query.data.items);
    if (
      query.isFetching ||
      isOutdated(monthIdsQuery(source, month, timeZone).queryKey)
    )
      outdated.add(month);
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
  const pageKey = (month: string, page: number, window: number) => [
    ...source.itemsKey,
    'page',
    month,
    timeZone,
    page,
    window,
  ];
  const pageQueries = useQueries({
    queries: wanted.map(({ month, page, settled }) => ({
      queryKey: pageKey(month, page, signingWindow),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        source.items({ month, timeZone, page, pageSize: PAGE_SIZE }, signal),
      enabled: settled,
      // Its URLs work for a while yet.
      placeholderData: () =>
        queryClient.getQueryData<TimelinePage<Other>>(
          pageKey(month, page, signingWindow - 1),
        ),
    })),
  });

  const contents = new Map<string, SquareContents<Other>>();
  wanted.forEach(({ month, page: number }, i) => {
    const query = pageQueries[i];
    const page = query?.data;
    if (!page) return;
    for (const square of contentsOf(page)) {
      const { id } = square.type === 'item' ? square.item : square.other;
      contents.set(id, square);
    }
    if (page.pageCount <= 1 && !isLong.has(month)) {
      loaded.set(month, squaresOf(page));
      if (
        query.isFetching ||
        query.isPlaceholderData ||
        isOutdated(pageKey(month, number, signingWindow))
      ) {
        outdated.add(month);
      }
    }
  });

  // One with more than a page by now, though it was short when the months were read: its squares can't be
  // told apart until they've been read again.
  const { monthsKey } = source;
  const outgrown = wanted
    .filter(
      ({ month }, i) =>
        !isLong.has(month) && (pageQueries[i]?.data?.pageCount ?? 0) > 1,
    )
    .map(({ month }) => month)
    .join();
  useEffect(() => {
    if (outgrown) void queryClient.invalidateQueries({ queryKey: monthsKey });
  }, [outgrown, queryClient, monthsKey]);

  const failed = [...idQueries, ...pageQueries].filter(({ error }) => error);
  return {
    /** What's in each square that has loaded, by its ID. */
    contents,
    loaded,
    /** Those of `loaded` that may be behind the list. */
    outdated,
    /** The months with any squares on screen. */
    onScreen: new Set(months.keys()),
    /** Loads what couldn't be again, or undefined if everything could. */
    retry:
      failed.length > 0
        ? () => failed.forEach((query) => void query.refetch())
        : undefined,
  };
}
