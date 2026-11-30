import type { HistoryPoint } from '@projects/finance-contracts';

export const RANGES = [
  { key: '1m', label: '1M', days: 30 },
  { key: '3m', label: '3M', days: 91 },
  { key: '1y', label: '1Y', days: 365 },
  { key: 'all', label: 'All', days: null },
] as const;

export type RangeKey = (typeof RANGES)[number]['key'];

export const DEFAULT_RANGE: RangeKey = '3m';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The points in the last `range`, counted back from `end` (YYYY-MM-DD, the latest day in the data,
 * so every chart on a page ends on the same day).
 */
export function inRange(
  points: HistoryPoint[],
  range: RangeKey,
  end: string | undefined,
): HistoryPoint[] {
  const days = RANGES.find((r) => r.key === range)?.days;
  if (!days || !end) return points;
  const start = new Date(Date.parse(`${end}T00:00:00Z`) - (days - 1) * DAY_MS)
    .toISOString()
    .slice(0, 10);
  return points.filter((point) => point.date >= start);
}
