'use client';

import { cn } from 'cn';
import { ArrowUpIcon, RotateCwIcon } from 'lucide-react';
import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

import {
  formatCount,
  formatMonth,
  type GridSizes,
  heightAt,
  isNotFound,
  type ItemSelection,
  type Layout,
  newestAdded,
  rowKey,
  samePlace,
  type TimelineSource,
  type TimelineSquare,
  useTimeline,
} from '@libs/photos-library-client';
import type {
  AlbumItemSummary,
  ItemIdsQuery,
  SelectableItem,
} from '@libs/photos-library-contracts';
import { Button, Checkbox } from '@libs/web-ui';

import { ItemGridSkeleton, ItemTile, SelectableTile } from '../item-grid';

import { DateBar } from './date-bar';

/** Rows this far off screen are there too, so scrolling gently doesn't catch them loading. */
const MARGIN = 600;
/** The rows are worked out again each time the grid has scrolled this far. */
const STEP = 200;
/** A list this many screens tall gets a date bar, and keeps it until it's under the second. */
const DATE_BAR_SCREENS = [4, 2] as const;
/** What the selection's bar covers under the app's header. */
const SELECTION_BAR_HEIGHT = 72;

const GRID_SIZES: GridSizes = {
  gap: 4,
  headingHeight: 72,
  firstHeadingHeight: 40,
  // About as many as `ItemGridSkeleton`, which goes by the window's width: the grid is narrower, by the
  // page's padding.
  columnsFor: (width) => {
    if (width >= 1200) return 7;
    if (width >= 960) return 6;
    if (width >= 704) return 5;
    if (width >= 576) return 4;
    return 3;
  },
};

const isSelectable = ({ selectable }: TimelineSquare) => selectable !== false;

/** How far down the grid the top of the screen is, under the app's header. */
function offsetOf(grid: HTMLElement): number {
  const header = parseFloat(getComputedStyle(grid).scrollMarginTop) || 0;
  return header - grid.getBoundingClientRect().top;
}

/**
 * All of a list as squares, by month, however long it is: it's laid out from how many each month has,
 * and only what's on screen exists, or loads once it has stayed there. What's added while it's open
 * waits behind a button, since it would move what someone's looking at.
 */
export function Timeline<Other extends { id: string } = never>({
  source,
  selection,
  selectable = true,
  hrefFor,
  renderMark,
  renderOther,
  empty,
}: {
  /** Give it a `key` that changes with the list. */
  source: TimelineSource<Other>;
  selection: ItemSelection;
  /** Whether selecting can start from a square, by the circle that hovering it shows. */
  selectable?: boolean;
  hrefFor: (item: AlbumItemSummary) => string;
  /** The app's own badge over an item, if it has one. */
  renderMark?: (item: AlbumItemSummary) => ReactNode;
  /** A square of the app's own, if the source has any. */
  renderOther?: (
    other: Other,
    state: {
      /** Whether to hold off loading its thumbnails. */
      waiting: boolean;
      /** Whether items are being selected, which it isn't one of. */
      selecting: boolean;
    },
  ) => ReactNode;
  /** When there's nothing in it. */
  empty: ReactNode;
}) {
  const [grid, setGrid] = useState<HTMLElement | null>(null);
  const [{ width, height, fullWidth }, setSize] = useState({
    width: 0,
    height: 0,
    /** With the date bar's part. */
    fullWidth: 0,
  });
  const frame = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0);
  useLayoutEffect(() => {
    if (!grid) return;
    const measure = () =>
      setSize((was) => {
        const now = {
          width: grid.clientWidth,
          height: window.innerHeight,
          fullWidth: frame.current?.clientWidth ?? 0,
        };
        return was.width === now.width &&
          was.height === now.height &&
          was.fullWidth === now.fullWidth
          ? was
          : now;
      });
    const onScroll = () => setStep(Math.floor(offsetOf(grid) / STEP));
    measure();
    onScroll();
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', onScroll);
    };
  }, [grid]);

  const {
    timeZone,
    months,
    latest,
    shown,
    layout,
    rows,
    idsOf,
    contents,
    isWaiting,
    added,
    showAdded,
    showRange,
    refetch,
    retry,
  } = useTimeline(source, {
    sizes: GRID_SIZES,
    width,
    from: step * STEP - MARGIN,
    to: (step + 1) * STEP + height + MARGIN,
  });
  // The app's error.tsx offers to try again. If the whole list is gone, its page is about to say so.
  if (months.error && !months.data && !isNotFound(months.error)) {
    throw months.error;
  }

  // By the width without the bar: it makes the grid narrower, and so another height.
  // The bar also hides the browser's scrollbar, which can make room for another column, and so a list
  // too short for the bar: it takes far less than that to lose it, or it would come and go forever.
  const [isLong, setIsLong] = useState(false);
  const [longFrom, longUntil] = DATE_BAR_SCREENS;
  const screens =
    height === 0 ? 0 : heightAt(shown, fullWidth, GRID_SIZES) / height;
  if (isLong ? screens < longUntil : screens > longFrom) setIsLong(!isLong);

  const goTo = (offset: number) => {
    if (!grid) return;
    window.scrollBy({ top: offset - offsetOf(grid), behavior: 'instant' });
  };
  /** What the selection's bar covers, if it's there. */
  const covered = selection.active ? SELECTION_BAR_HEIGHT : 0;
  const goToMonth = (top: number) => goTo(top - (top > 0 ? covered : 0));

  // What's on screen stays where it is when squares above it come or go, the grid changes width, or
  // something over the grid (the selection's bar) does.
  const place = useRef<{ layout: Layout; top: number; active: boolean }>(null);
  /** Whether selecting started from a square, which has to stay under the pointer. */
  const fromSquare = useRef(false);
  const goToNext = useRef<string>(null);
  useLayoutEffect(() => {
    const { active } = selection;
    // Even if the grid went first, with the last of what was in it.
    if (!active) fromSquare.current = false;
    if (!grid || width === 0) return;
    const top = grid.getBoundingClientRect().top + window.scrollY;
    const was = place.current;
    place.current = { layout, top, active };
    if (was && (was.layout !== layout || was.top !== top)) {
      // Where it would be if the grid hadn't moved.
      const offset = offsetOf(grid) + top - was.top;
      // At the top of the page, the grid can move with what's above it, other than for the selection's
      // bar when a square was clicked. Once that goes, the page goes back.
      const holds = was.active !== active && (!active || fromSquare.current);
      if (offset > 0 || holds) {
        goTo(
          was.layout === layout || offset <= 0
            ? offset
            : samePlace(was.layout, layout, offset),
        );
      }
      const target = layout.months.find((m) => m.month === goToNext.current);
      if (target) goToMonth(target.top);
      goToNext.current = null;
      setStep(Math.floor(offsetOf(grid) / STEP));
    }
  });

  const onShowAdded = () => {
    goToNext.current = newestAdded(shown, latest) ?? null;
    showAdded();
  };

  const [selecting, setSelecting] = useState<'busy' | 'failed'>();
  // What was asked for before selecting stopped isn't for the next time.
  const session = useRef<AbortController>(null);
  useEffect(() => {
    if (!selection.active) return;
    const controller = new AbortController();
    session.current = controller;
    return () => {
      controller.abort();
      setSelecting(undefined);
    };
  }, [selection.active]);
  /** The month of the selection's anchor, which may be off screen by now. */
  const anchorMonth = useRef<string>(null);
  /** Selects what the service says is there now, from one month to another, and shows all of it. */
  const select = async (
    query: ItemIdsQuery,
    [from, to]: [string, string],
    apply: (found: SelectableItem[]) => void,
  ) => {
    const signal = session.current?.signal;
    setSelecting('busy');
    let found: { items: TimelineSquare[] };
    try {
      found = await source.ids(query, signal);
      if (signal?.aborted) return;
      apply(found.items.filter(isSelectable));
      setSelecting(undefined);
    } catch {
      if (!signal?.aborted) setSelecting('failed');
      return;
    }
    await refetch();
    if (signal?.aborted) return;
    showRange({
      newest: from > to ? from : to,
      oldest: from > to ? to : from,
      ids: new Set(found.items.map(({ id }) => id)),
    });
  };

  /** A click on a square while selecting. */
  const onSelect = (item: AlbumItemSummary, month: string, range: boolean) => {
    const { anchor } = selection;
    if (!range || anchor === null || anchor === item.id) {
      setSelecting(undefined);
      selection.toggle(item);
      anchorMonth.current = month;
      return;
    }
    void select(
      { from: anchor, to: item.id },
      [anchorMonth.current ?? month, month],
      (found) => {
        selection.addRange(found, item.id);
        anchorMonth.current = month;
      },
    );
  };

  /** A month's items, if it's known which they are. */
  const selectableIn = (month: string) =>
    shown.find((m) => m.month === month)?.ids?.filter(isSelectable);
  /** Whether all of a month is selected, or undefined until it's known what's in it. */
  const selectedIn = (month: string): boolean | 'indeterminate' | undefined => {
    if (selection.items.length === 0) return false;
    const ids = selectableIn(month);
    if (!ids) return undefined;
    const count = ids.filter(({ id }) => selection.has(id)).length;
    if (count === 0) return false;
    return count === ids.length ? true : 'indeterminate';
  };
  const onSelectMonth = (month: string) => {
    const was = selectedIn(month);
    if (was === true) {
      selection.remove((selectableIn(month) ?? []).map(({ id }) => id));
      return;
    }
    void select({ month, timeZone }, [month, month], (found) => {
      if (was === undefined && found.every(({ id }) => selection.has(id))) {
        selection.remove(found.map(({ id }) => id));
      } else {
        selection.addRange(found, selection.anchor);
      }
    });
  };

  if (months.data && latest.length === 0 && shown.length === 0) return empty;

  return (
    // The browser would keep its place too, moving it twice.
    <div ref={frame} className="flex [overflow-anchor:none]">
      <div className="min-w-0 flex-1">
        <Notices
          lower={selection.active}
          added={added}
          onShowAdded={onShowAdded}
          onRetry={retry}
          problem={
            selecting === 'failed' ? "Couldn't select those. Try again?" : null
          }
        />
        <div
          ref={setGrid}
          className="relative scroll-mt-(--album-sticky-top,0px)"
          style={{ height: layout.height || undefined }}
          aria-busy={selecting === 'busy' || !months.data}
        >
          {!months.data && <ItemGridSkeleton />}
          {rows.map((row) =>
            row.type === 'heading' ? (
              <div
                key={rowKey(row)}
                className="absolute inset-x-0 flex items-end gap-3 pb-3"
                style={{ top: row.top, height: row.height }}
              >
                {selection.active && (
                  <Checkbox
                    checked={selectedIn(row.month) ?? false}
                    disabled={selectableIn(row.month)?.length === 0}
                    onCheckedChange={() => onSelectMonth(row.month)}
                    aria-label={`Select ${formatMonth(row.month)}`}
                    className={cn(
                      'mb-1 size-5 rounded-full',
                      selectedIn(row.month) === undefined && 'opacity-50',
                    )}
                  />
                )}
                <h2 className="font-display text-lg font-semibold">
                  {formatMonth(row.month)}
                </h2>
              </div>
            ) : (
              <ul
                key={rowKey(row)}
                className="absolute inset-x-0 grid"
                style={{
                  top: row.top,
                  height: row.height,
                  gap: GRID_SIZES.gap,
                  gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))`,
                }}
              >
                {Array.from({ length: row.end - row.start }, (_, i) => {
                  const id = idsOf.get(row.month)?.[row.start + i]?.id;
                  const square =
                    id === undefined ? undefined : contents.get(id);
                  if (id === undefined || !square) {
                    return (
                      <li
                        key={id ?? i}
                        aria-hidden
                        className="aspect-square bg-muted"
                      />
                    );
                  }
                  const waiting = isWaiting(row, id);
                  if (square.type === 'other') {
                    return (
                      <li key={id}>
                        {renderOther?.(square.other, {
                          waiting,
                          selecting: selection.active,
                        })}
                      </li>
                    );
                  }
                  const { item } = square;
                  return (
                    <li key={item.id}>
                      {selection.active ? (
                        <SelectableTile
                          item={item}
                          mark={renderMark?.(item)}
                          waiting={waiting}
                          selected={selection.has(item.id)}
                          onToggle={(range) => onSelect(item, row.month, range)}
                        />
                      ) : (
                        <ItemTile
                          item={item}
                          mark={renderMark?.(item)}
                          waiting={waiting}
                          href={hrefFor(item)}
                          onSelect={
                            selectable
                              ? () => {
                                  fromSquare.current = true;
                                  onSelect(item, row.month, false);
                                }
                              : undefined
                          }
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            ),
          )}
        </div>
      </div>
      {grid && isLong && (
        <DateBar
          layout={layout}
          grid={grid}
          covered={covered}
          offsetOf={offsetOf}
          goTo={goTo}
          goToMonth={goToMonth}
        />
      )}
    </div>
  );
}

/** What there is to say about the grid, over it: it takes no room, so it moves nothing. */
function Notices({
  lower,
  added,
  onShowAdded,
  onRetry,
  problem,
}: {
  /** Under the selection's bar. */
  lower: boolean;
  /** How many items are waiting to be shown. */
  added: number;
  onShowAdded: () => void;
  /** If some didn't load. */
  onRetry: (() => void) | undefined;
  problem: string | null;
}) {
  return (
    <div
      className={cn(
        'pointer-events-none sticky z-10 flex h-0 flex-col items-center gap-2 *:pointer-events-auto',
        lower
          ? 'top-[calc(var(--album-sticky-top,0px)+5.25rem)]'
          : 'top-[calc(var(--album-sticky-top,0px)+var(--floating-bar-height,0px)+0.75rem)]',
      )}
      role="status"
    >
      {added > 0 && (
        <Button
          className="shrink-0 rounded-full shadow-lg"
          onClick={onShowAdded}
        >
          <ArrowUpIcon data-icon="inline-start" />
          {formatCount(added, 'new item')}
        </Button>
      )}
      {onRetry && (
        <Button
          variant="secondary"
          className="shrink-0 rounded-full shadow-lg"
          onClick={onRetry}
        >
          <RotateCwIcon data-icon="inline-start" />
          Some didn&apos;t load. Try again
        </Button>
      )}
      {problem && (
        <p className="shrink-0 rounded-full bg-destructive px-4 py-2 text-sm font-medium text-white shadow-lg">
          {problem}
        </p>
      )}
    </div>
  );
}
