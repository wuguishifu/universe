import type { TimelineMonths, TimelineSquare } from './source';

/** How many squares each month has, newest first. */
export type Months = TimelineMonths['months'];

/**
 * What the grid shows of a month. While it's on screen that's exactly which squares, so that it stays
 * the same as others arrive; otherwise only how many.
 */
export type ShownMonth = {
  month: string;
  count: number;
  ids?: readonly TimelineSquare[];
  /** `ids` are from before the list last changed, until they've been read again. */
  outdated?: boolean;
};

/** How big things are in a platform's grid. */
export type GridSizes = {
  /** Between squares, and between rows of them. */
  gap: number;
  /** A month's name, with the space over it. The first has its own, as there's nothing over it. */
  headingHeight: number;
  firstHeadingHeight: number;
  /** Squares in a row, for a grid this wide. */
  columnsFor: (width: number) => number;
};

/** A month's name, or a row of its squares: those from `start` up to `end`, counted in the month. */
export type Row = {
  month: string;
  /** From the top of the grid. */
  top: number;
  height: number;
} & ({ type: 'heading' } | { type: 'squares'; start: number; end: number });

type LaidOutMonth = ShownMonth & { top: number };

/** Where everything in the grid goes. It's all squares, so how many there are is enough to know. */
export type Layout = {
  rows: Row[];
  height: number;
  columns: number;
  /** A square's width and height. */
  size: number;
  sizes: GridSizes;
  /** Each month, and where its heading is. */
  months: LaidOutMonth[];
};

function squaresFor(
  width: number,
  { gap, columnsFor }: GridSizes,
): { columns: number; size: number } {
  const columns = columnsFor(width);
  return { columns, size: (width - gap * (columns - 1)) / columns };
}

const headingAt = (
  top: number,
  { headingHeight, firstHeadingHeight }: GridSizes,
) => (top === 0 ? firstHeadingHeight : headingHeight);

/** How tall the grid would be at this width, without laying it out. */
export function heightAt(
  months: Months,
  width: number,
  sizes: GridSizes,
): number {
  const { columns, size } = squaresFor(width, sizes);
  return months.reduce(
    (top, { count }) =>
      top +
      headingAt(top, sizes) +
      Math.ceil(count / columns) * (size + sizes.gap),
    0,
  );
}

export function layOut(
  months: readonly ShownMonth[],
  width: number,
  sizes: GridSizes,
): Layout {
  const { columns, size } = squaresFor(width, sizes);
  const rows: Row[] = [];
  const tops: Layout['months'] = [];
  let top = 0;
  for (const shown of months) {
    const { month, count } = shown;
    tops.push({ ...shown, top });
    const height = headingAt(top, sizes);
    rows.push({ type: 'heading', month, top, height });
    top += height;
    for (let start = 0; start < count; start += columns) {
      const end = Math.min(start + columns, count);
      rows.push({ type: 'squares', month, start, end, top, height: size });
      top += size + sizes.gap;
    }
  }
  return { rows, height: top, columns, size, sizes, months: tops };
}

/** The rows with any part between two distances from the top: the first, and the one after the last. */
export function rowsBetween(
  { rows }: Layout,
  from: number,
  to: number,
): [number, number] {
  return [
    firstWhere(rows, (row) => row.top + row.height > from),
    firstWhere(rows, (row) => row.top >= to),
  ];
}

/** The month at a distance from the top, or the first or last beyond the ends. */
export function monthAt(
  { months }: Layout,
  offset: number,
): Layout['months'][number] | undefined {
  return (
    months[
      Math.max(
        0,
        firstWhere(months, (month) => month.top > offset),
      ) - 1
    ] ?? months[0]
  );
}

/**
 * How far down `next` shows what `offset` does in `previous`, once squares have come or gone, or the
 * grid is another width. It goes by a square in the middle of the row there, so a few more or fewer
 * before it leave it in the same row.
 */
export function samePlace(
  previous: Layout,
  next: Layout,
  offset: number,
): number {
  // What's there until the months have loaded isn't any of them, so there's nothing to follow.
  if (previous.rows.length === 0) return offset;
  const [index] = rowsBetween(previous, offset, offset);
  const row = previous.rows[index];
  if (!row) return next.height - (previous.height - offset);
  const before = previous.months.find(({ month }) => month === row.month);
  const now = next.months.find(({ month }) => month === row.month);
  if (!before || !now) {
    // Its month is gone: the next one down is where it was.
    const below = next.months.find(({ month }) => month < row.month);
    return below?.top ?? next.height;
  }
  if (row.type === 'heading') return now.top + offset - row.top;
  const middle = Math.floor((row.start + row.end - 1) / 2);
  const [was, is] = sameSquare(before, now, middle);
  return squareTop(next, now, is) + offset - squareTop(previous, before, was);
}

/** The nearest square to this one that's still in the month: where it was, and where it is. */
function sameSquare(
  before: ShownMonth,
  now: ShownMonth,
  square: number,
): [number, number] {
  if (before.ids && now.ids) {
    const places = placesOf(now.ids);
    for (let away = 0; away < before.count; away++) {
      for (const was of [square + away, square - away]) {
        const id = before.ids[was]?.id;
        const is = id === undefined ? undefined : places.get(id);
        if (is !== undefined) return [was, is];
      }
    }
  }
  // Without knowing which squares they are, by how far it is from the end: what's added to a month is
  // mostly newer than what's on screen.
  const is = now.count - (before.count - square);
  return [square, Math.min(Math.max(0, is), now.count - 1)];
}

/** How far down the grid a square's row is. */
export function squareTop(
  { columns, size, sizes }: Layout,
  { top }: LaidOutMonth,
  square: number,
): number {
  return (
    top +
    headingAt(top, sizes) +
    Math.floor(square / columns) * (size + sizes.gap)
  );
}

/** Where a square is among all of them, from 0: its month, and where it is in that. */
export function placeAt<M extends ShownMonth>(
  months: readonly M[],
  position: number,
): { month: M; place: number } | undefined {
  let before = 0;
  for (const month of months) {
    if (position < before + month.count) {
      return position < before
        ? undefined
        : { month, place: position - before };
    }
    before += month.count;
  }
  return undefined;
}

/** Which of all the squares this is, from 0, if its month is shown by its squares. */
export function positionOf(
  months: readonly ShownMonth[],
  id: string,
): number | undefined {
  let before = 0;
  for (const { ids, count } of months) {
    const place = ids && placesOf(ids).get(id);
    if (place !== undefined) return before + place;
    before += count;
  }
  return undefined;
}

/**
 * The months with only their items, for going through those one by one. How many a month has is known
 * before its squares are, so the others stay where they are as it loads.
 */
export function onlyItems(
  shown: readonly ShownMonth[],
  latest: Months,
): ShownMonth[] {
  const now = new Map(
    latest.map(({ month, count, others = [] }) => [
      month,
      count - others.length,
    ]),
  );
  return shown.map((was) => {
    if (was.ids) {
      const ids = was.ids.filter(({ selectable }) => selectable !== false);
      // The count alone doesn't say whether any were left out: it can be behind them.
      const isSame = ids.length === was.ids.length && ids.length === was.count;
      return isSame ? was : { ...was, count: ids.length, ids };
    }
    // What it shows can be behind `latest`, but it has everything there is once it loads.
    const count = now.get(was.month) ?? was.count;
    return count === was.count ? was : { ...was, count };
  });
}

const places = new WeakMap<
  readonly TimelineSquare[],
  ReadonlyMap<string, number>
>();

/** Where each item is in the list. Worked out once for each list: this is asked on every scroll. */
export function placesOf(
  items: readonly TimelineSquare[],
): ReadonlyMap<string, number> {
  let found = places.get(items);
  if (!found) {
    found = new Map(items.map(({ id }, i) => [id, i]));
    places.set(items, found);
  }
  return found;
}

/** Years closer than this on the date bar would run into each other. */
const YEAR_HEIGHT = 20;

/** Somewhere on a date bar: a month, and how far down the bar it is, from 0 to 1. */
export type DateStop = { month: Layout['months'][number]; at: number };

/**
 * Where each year starts on a bar this tall, from 0 to 1 at the furthest the list scrolls (`range`),
 * leaving out those without room.
 */
export function yearMarks(
  { months }: Layout,
  range: number,
  barHeight: number,
): (DateStop & { year: string })[] {
  return yearsOf(
    months.map((month) => ({ month, at: Math.min(1, month.top / range) })),
    YEAR_HEIGHT / barHeight,
  );
}

/** The first of each year's stops, leaving out those closer than `spacing` to the one before. */
export function yearsOf(
  stops: readonly DateStop[],
  spacing: number,
): (DateStop & { year: string })[] {
  const years: ReturnType<typeof yearsOf> = [];
  let last: string | undefined;
  for (const stop of stops) {
    const year = stop.month.month.slice(0, 4);
    if (year === last) continue;
    last = year;
    const above = years.at(-1);
    if (!above || stop.at - above.at >= spacing) years.push({ ...stop, year });
  }
  return years;
}

/**
 * Where each month is on a date bar that's dragged from month to month. By how far down the list alone,
 * a finger couldn't stop at a month with a few squares in a list of thousands, so each is at least
 * `spacing` from the next, as long as that leaves some of the bar to go by the list.
 */
export function dateStops(
  { months }: Layout,
  range: number,
  spacing: number,
): DateStop[] {
  const between = Math.max(1, months.length - 1);
  const least = Math.min(spacing, MOST_SPACING / between);
  return months.map((month, i) => ({
    month,
    at:
      i * least +
      (1 - between * least) * Math.min(1, month.top / Math.max(1, range)),
  }));
}

/** How much of a date bar goes on keeping its months apart, at most. */
const MOST_SPACING = 0.7;

/** How many squares `latest` has that `shown` doesn't, by its months. */
export function countAdded(shown: Months, latest: Months): number {
  const counts = new Map(shown.map(({ month, count }) => [month, count]));
  return latest.reduce(
    (added, { month, count }) =>
      added + Math.max(0, count - (counts.get(month) ?? 0)),
    0,
  );
}

/** The newest month with more squares in `latest` than in `shown`. */
export function newestAdded(shown: Months, latest: Months): string | undefined {
  const counts = new Map(shown.map(({ month, count }) => [month, count]));
  return latest.find(({ month, count }) => count > (counts.get(month) ?? 0))
    ?.month;
}

/** The index of the first that passes, in a list where all after it do too, or its length. */
function firstWhere<T>(list: readonly T[], passes: (value: T) => boolean) {
  let low = 0;
  let high = list.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const value = list[middle];
    if (value !== undefined && passes(value)) high = middle;
    else low = middle + 1;
  }
  return low;
}
