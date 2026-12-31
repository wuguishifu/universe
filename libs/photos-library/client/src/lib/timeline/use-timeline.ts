import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';

import {
  countAdded,
  type GridSizes,
  layOut,
  type Months,
  type Row,
  rowsBetween,
  type ShownMonth,
} from './layout';
import {
  addOthers,
  keepUp,
  type SelectedRange,
  showAll,
  showSelected,
} from './shown';
import {
  timelineMonths,
  type TimelineSource,
  type TimelineSquare,
  viewerTimeZone,
} from './source';
import { useSettled } from './use-settled';
import { monthIdsQuery, useTimelineItems } from './use-timeline-items';

const NO_MONTHS: Months = [];

/** What tells a grid's rows apart, as long as its squares are the same. */
export const rowKey = (row: Row) =>
  row.type === 'heading' ? row.month : `${row.month}:${row.start}`;

/**
 * What a platform's grid draws of a list, however long it is: it's laid out from how many squares each
 * month has, and only the rows on screen are given, or load once they've stayed there. What's added
 * while it's open waits (`added`) until `showAdded`, since it would move what someone's looking at.
 */
export function useTimeline<Other extends { id: string } = never>(
  source: TimelineSource<Other>,
  {
    sizes,
    width,
    from,
    to,
  }: {
    sizes: GridSizes;
    /** The grid's. Nothing is on screen until it's known, and it's 0. */
    width: number;
    /** Which part of the grid to have rows for, by how far down it is: what's on screen, and a margin. */
    from: number;
    to: number;
  },
) {
  const queryClient = useQueryClient();
  const [timeZone] = useState(viewerTimeZone);
  const months = useQuery(timelineMonths(source));
  const latest = months.data?.months ?? NO_MONTHS;

  const [shown, setShown] = useState<ShownMonth[]>([]);
  const layout = useMemo(
    () => layOut(shown, width || 1, sizes),
    [shown, width, sizes],
  );
  const rows = useMemo(() => {
    if (width === 0) return [];
    const [first, end] = rowsBetween(layout, from, to);
    return layout.rows.slice(first, end);
  }, [layout, width, from, to]);

  const settled = useSettled(rows.map(rowKey));
  const { contents, loaded, outdated, onScreen, retry } = useTimelineItems(
    source,
    timeZone,
    {
      shown,
      latest,
      squares: rows.flatMap((row) =>
        row.type === 'squares'
          ? [{ ...row, settled: settled.has(rowKey(row)) }]
          : [],
      ),
    },
  );

  const [showingAll, setShowingAll] = useState(false);
  const [justSelected, setJustSelected] = useState<readonly SelectedRange[]>(
    [],
  );
  const [keptUpWith, setKeptUpWith] = useState(latest);
  let next: ShownMonth[];
  if (showingAll) {
    next = showAll(latest, loaded, outdated);
  } else if (justSelected.length > 0) {
    next = justSelected.reduce(
      (all, range) => showSelected(all, latest, loaded, outdated, range),
      shown,
    );
  } else {
    next = keepUp(shown, latest, loaded, outdated, onScreen);
    if (latest !== keptUpWith) {
      next = addOthers(next, latest);
      setKeptUpWith(latest);
    }
  }
  if (showingAll) setShowingAll(false);
  if (justSelected.length > 0) setJustSelected([]);
  if (next !== shown) setShown(next);

  // Thumbnails that have been on screen, which the platform still has: they don't wait again.
  const [seen] = useState(() => new Set<string>());
  const idsOf = new Map(shown.map(({ month, ids }) => [month, ids]));
  useEffect(() => {
    for (const row of rows) {
      if (row.type === 'heading' || !settled.has(rowKey(row))) continue;
      for (const { id } of idsOf.get(row.month)?.slice(row.start, row.end) ??
        []) {
        if (contents.has(id)) seen.add(id);
      }
    }
  });

  /** Reads the list again, as it is now, and resolves once what's on screen has been. */
  const refetch = useCallback(
    () =>
      Promise.all(
        [source.monthsKey, source.itemsKey].map((queryKey) =>
          queryClient.refetchQueries({ queryKey, type: 'active' }),
        ),
      ),
    [queryClient, source],
  );

  /**
   * Which squares the grid shows of a month, without those waiting to be shown (`added`). One it hasn't
   * shown the squares of is asked for, unless it has been lately and hasn't changed since.
   */
  const squaresIn = async (
    month: string,
  ): Promise<readonly TimelineSquare[]> => {
    const ids = idsOf.get(month);
    if (ids) return ids;
    const { items } = await queryClient.fetchQuery(
      monthIdsQuery(source, month, timeZone),
    );
    return items;
  };

  return {
    timeZone,
    /** How many squares each month has now, as it was read: `latest` is that, or none until it is. */
    months,
    latest,
    /** What the grid shows, which `layout` places. */
    shown,
    layout,
    /** Those between `from` and `to`. */
    rows,
    /** Which squares a month shows, if that's known. */
    idsOf,
    squaresIn,
    /** What's in each square that has loaded, by its ID. */
    contents,
    /** Whether to hold off loading a square's thumbnail: its row may only be passing by. */
    isWaiting: (row: Row, id: string) =>
      !settled.has(rowKey(row)) && !seen.has(id),
    /** How many squares are waiting to be shown. */
    added: showingAll ? 0 : countAdded(shown, latest),
    showAdded: () => setShowingAll(true),
    /** Shows a range that was selected, with what was waiting in it. `refetch` first. */
    showRange: (range: SelectedRange) =>
      setJustSelected((others) => [...others, range]),
    refetch,
    /** Loads what couldn't be again, or undefined if everything could. */
    retry,
  };
}
