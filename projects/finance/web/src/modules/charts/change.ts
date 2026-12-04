import type { HistoryPoint } from '@projects/finance-contracts';

import { formatMoney, formatPercent } from '../format';

/**
 * "+$1,234 (+2.1%) since Nov 3" for the first to the last point, or null with fewer than two.
 * The percentage is of the start's size, so a balance owed that grows reads as a negative
 * percentage. It is left out when the start is zero, or negative with an end above zero, where it
 * means nothing.
 */
export function describeChange(
  points: HistoryPoint[],
  formatStart: (date: string) => string,
): string | null {
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last || points.length < 2) return null;

  const delta = last.value - first.value;
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '';
  const amount = `${sign}${formatMoney(Math.abs(delta), 'USD', { cents: false })}`;
  const percent =
    first.value > 0 || (first.value < 0 && last.value <= 0)
      ? ` (${sign}${formatPercent(Math.abs(delta / first.value))})`
      : '';
  return `${amount}${percent} since ${formatStart(first.date)}`;
}
