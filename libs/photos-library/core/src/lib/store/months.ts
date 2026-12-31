import { and, sql, type SQL, type SQLWrapper } from 'drizzle-orm';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Months as someone in a time zone has them. When each starts is worked out here rather than in
 * Postgres, which doesn't know every name a browser has for a time zone (`Asia/Calcutta`, say).
 */

/** Whether `at` is in this month, or no condition without one. */
export function inMonth(
  at: SQLWrapper,
  { month, timeZone }: { month?: string; timeZone?: string },
): SQL | undefined {
  if (month === undefined) return undefined;
  if (timeZone === undefined) throw new Error('A month needs a time zone');
  // Raw SQL takes no Date.
  const start = startOfMonth(month, timeZone).toISOString();
  const end = startOfMonth(monthAfter(month), timeZone).toISOString();
  return and(
    sql`${at} >= ${start}::timestamptz`,
    sql`${at} < ${end}::timestamptz`,
  );
}

/** A month, and when it starts. */
export type MonthStart = { month: string; start: Date };

/** The months from one time through another, and the one after, which is when the last of them ends. */
export function monthStarts(
  { from, to }: { from: Date; to: Date },
  timeZone: string,
): MonthStart[] {
  const months: MonthStart[] = [];
  let month = clock(timeZone)(from).slice(0, 7);
  for (;;) {
    const start = startOfMonth(month, timeZone);
    months.push({ month, start });
    if (start > to) return months;
    month = monthAfter(month);
  }
}

/** Which of `months` `at` is in, from 1, for `countsByMonth`. */
export function monthNumber(at: SQLWrapper, months: MonthStart[]): SQL<number> {
  const starts = months.map(({ start }) => start.toISOString()).join(',');
  return sql<number>`width_bucket(${at}, ${`{${starts}}`}::timestamptz[])`;
}

/** What was counted by `monthNumber`, newest first, with anything else that was read by it. */
export function countsByMonth<T extends { count: number }>(
  counted: (T & { number: number })[],
  months: MonthStart[],
): (Omit<T, 'number'> & { month: string })[] {
  return (
    [...counted]
      .sort((a, b) => b.number - a.number)
      // Something added since `months` were read can be outside them: the last only ends the others.
      .flatMap(({ number, ...rest }) => {
        const month = number < months.length && months[number - 1]?.month;
        return month ? { ...rest, month } : [];
      })
  );
}

/** The first moment of a month, as `YYYY-MM`. */
export function startOfMonth(month: string, timeZone: string): Date {
  const timeAt = clock(timeZone);
  const utc = Date.parse(`${month}-01T00:00:00Z`);
  // It's midnight there, by the offset from UTC of the day before or the day after. They differ when
  // the clocks change around then: the first that's in the month already is when it starts.
  const [first] = [utc - DAY_MS, utc + DAY_MS]
    .map((at) => utc - (Date.parse(`${timeAt(new Date(at))}Z`) - at))
    .sort((a, b) => a - b)
    .filter((at) => timeAt(new Date(at)).startsWith(month));
  return new Date(first ?? utc);
}

function monthAfter(month: string): string {
  const next = new Date(`${month}-01T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  return next.toISOString().slice(0, 7);
}

const clocks = new Map<string, Intl.DateTimeFormat>();

/** What a clock in the time zone says at a time, as `YYYY-MM-DDTHH:mm:ss`. */
function clock(timeZone: string): (at: Date) => string {
  // Slow to make, and there are only a few hundred.
  const format =
    clocks.get(timeZone) ??
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      calendar: 'gregory',
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  clocks.set(timeZone, format);
  return (at) => {
    const parts = new Map(
      format.formatToParts(at).map(({ type, value }) => [type, value]),
    );
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.get(type) ?? '';
    return `${part('year').padStart(4, '0')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}:${part('second')}`;
  };
}
