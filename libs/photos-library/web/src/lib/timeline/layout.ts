import type { ListMonths } from '@libs/photos-library-contracts';

/** How many squares each month has, newest first. */
export type Months = ListMonths['months'];

/** Between squares, and between rows of them. */
export const GAP = 4;
/** A month's name, with the space over it. The first has less. */
const HEADING_HEIGHT = 72;
const FIRST_HEADING_HEIGHT = 40;

/** A month's name, or a row of its squares: those from `start` up to `end`, counted in the month. */
export type Row = {
  month: string;
  /** From the top of the grid. */
  top: number;
  height: number;
} & ({ type: 'heading' } | { type: 'squares'; start: number; end: number });

/** Where everything in the grid goes. It's all squares, so how many there are is enough to know. */
export type Layout = {
  rows: Row[];
  height: number;
  columns: number;
  /** A square's width and height. */
  size: number;
  /** Each month, its count, and where its heading is. */
  months: { month: string; count: number; top: number }[];
};

/** Squares in a row, for a grid this wide. */
export function columnsFor(width: number): number {
  if (width >= 1200) return 7;
  if (width >= 960) return 6;
  if (width >= 704) return 5;
  if (width >= 576) return 4;
  return 3;
}

export function layOut(months: Months, width: number): Layout {
  const columns = columnsFor(width);
  const size = (width - GAP * (columns - 1)) / columns;
  const rows: Row[] = [];
  const tops: Layout['months'] = [];
  let top = 0;
  for (const { month, count } of months) {
    tops.push({ month, count, top });
    const height = top === 0 ? FIRST_HEADING_HEIGHT : HEADING_HEIGHT;
    rows.push({ type: 'heading', month, top, height });
    top += height;
    for (let start = 0; start < count; start += columns) {
      const end = Math.min(start + columns, count);
      rows.push({ type: 'squares', month, start, end, top, height: size });
      top += size + GAP;
    }
  }
  return { rows, height: top, columns, size, months: tops };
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
 * grid is another width. A square is told by how far it is from the end of its month, since what's
 * added to one is mostly newer than what's on screen.
 */
export function samePlace(
  previous: Layout,
  next: Layout,
  offset: number,
): number {
  const [index] = rowsBetween(previous, offset, offset);
  const row = previous.rows[index];
  if (!row) return next.height - (previous.height - offset);
  const within = offset - row.top;
  const now = next.months.find(({ month }) => month === row.month);
  if (!now) {
    // Its month is gone: the next one down is where it was.
    const below = next.months.find(({ month }) => month < row.month);
    return below?.top ?? next.height;
  }
  if (row.type === 'heading') return now.top + within;
  const before = previous.months.find(({ month }) => month === row.month);
  const fromEnd = (before?.count ?? 0) - row.start;
  const square = Math.max(0, now.count - fromEnd);
  const target = next.rows.find(
    (other) =>
      other.type === 'squares' &&
      other.month === row.month &&
      square >= other.start &&
      square < other.end,
  );
  return (target?.top ?? now.top) + within;
}

/** Years closer than this on the date bar would run into each other. */
const YEAR_HEIGHT = 20;

/**
 * Where each year starts, from 0 at the top of the list to 1 at its end, leaving out those without room
 * on a bar this tall.
 */
export function yearMarks(
  { months, height }: Layout,
  barHeight: number,
): { year: string; at: number; month: Layout['months'][number] }[] {
  const marks: ReturnType<typeof yearMarks> = [];
  let last: string | undefined;
  for (const month of months) {
    const year = month.month.slice(0, 4);
    if (year === last) continue;
    last = year;
    const at = month.top / height;
    const above = marks.at(-1);
    if (!above || (at - above.at) * barHeight >= YEAR_HEIGHT) {
      marks.push({ year, at, month });
    }
  }
  return marks;
}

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
