import type { History, HistoryPoint } from '@projects/finance-contracts';

/** Totals are in this currency only, like the web app's. */
export const HISTORY_CURRENCY = 'USD';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Plaid account types whose balance is what's owed. */
const LIABILITY_TYPES = new Set(['credit', 'loan']);

export type HistorySnapshot = {
  accountId: string;
  itemId: string;
  /** YYYY-MM-DD, UTC. */
  date: string;
  type: string | null;
  current: number | null;
  isoCurrencyCode: string | null;
  unofficialCurrencyCode: string | null;
};

export type HistoryItem = { itemId: string; institutionName: string | null };

const isLiability = (type: string | null) =>
  type !== null && LIABILITY_TYPES.has(type);

const toDay = (date: string) => Date.parse(`${date}T00:00:00Z`);
const toDate = (day: number) => new Date(day).toISOString().slice(0, 10);
const cents = (value: number) => Math.round(value * 100) / 100;

/**
 * Daily net worth and per-item values from balance snapshots. Syncs don't land every day, so each
 * account's last balance carries forward: up to the latest day for accounts that still exist
 * (`activeAccountIds`), and only up to its last snapshot for ones Plaid stopped returning, so a
 * closed account doesn't count forever. Snapshots without a balance, or not in USD, are skipped.
 */
export function buildHistory({
  items,
  snapshots,
  activeAccountIds,
}: {
  /** In display order. */
  items: HistoryItem[];
  snapshots: HistorySnapshot[];
  activeAccountIds: ReadonlySet<string>;
}): History {
  const counted = snapshots.filter(
    (snapshot): snapshot is HistorySnapshot & { current: number } =>
      snapshot.current !== null &&
      (snapshot.isoCurrencyCode ??
        snapshot.unofficialCurrencyCode ??
        HISTORY_CURRENCY) === HISTORY_CURRENCY,
  );
  const empty = items.map((item) => ({
    ...item,
    liability: false,
    points: [],
  }));
  if (!counted.length) return { netWorth: [], items: empty };

  const end = Math.max(...counted.map((snapshot) => toDay(snapshot.date)));

  // Each account's signed balance (owed is negative) by day.
  const accounts = new Map<
    string,
    { itemId: string; byDay: Map<number, number> }
  >();
  for (const snapshot of counted) {
    let account = accounts.get(snapshot.accountId);
    if (!account) {
      account = { itemId: snapshot.itemId, byDay: new Map() };
      accounts.set(snapshot.accountId, account);
    }
    const sign = isLiability(snapshot.type) ? -1 : 1;
    account.byDay.set(toDay(snapshot.date), sign * snapshot.current);
  }

  const netWorth = new Map<number, number>();
  const byItem = new Map<string, Map<number, number>>();
  const add = (totals: Map<number, number>, day: number, value: number) =>
    totals.set(day, (totals.get(day) ?? 0) + value);

  for (const [accountId, { itemId, byDay }] of accounts) {
    const days = [...byDay.keys()].sort((a, b) => a - b);
    const first = days[0];
    const last = days[days.length - 1];
    if (first === undefined || last === undefined) continue;
    const stop = activeAccountIds.has(accountId) ? end : last;

    let itemTotals = byItem.get(itemId);
    if (!itemTotals) {
      itemTotals = new Map();
      byItem.set(itemId, itemTotals);
    }
    let value = 0;
    for (let day = first; day <= stop; day += DAY_MS) {
      value = byDay.get(day) ?? value;
      add(netWorth, day, value);
      add(itemTotals, day, value);
    }
  }

  const toPoints = (totals: Map<number, number>, sign = 1): HistoryPoint[] =>
    [...totals.entries()]
      .sort(([a], [b]) => a - b)
      .map(([day, value]) => ({
        date: toDate(day),
        value: cents(sign * value),
      }));

  // Whether everything in an item is owed, from every snapshot it has (not only USD ones).
  const typesByItem = new Map<string, (string | null)[]>();
  for (const snapshot of snapshots) {
    const types = typesByItem.get(snapshot.itemId) ?? [];
    types.push(snapshot.type);
    typesByItem.set(snapshot.itemId, types);
  }

  return {
    netWorth: toPoints(netWorth),
    items: items.map((item) => {
      const types = typesByItem.get(item.itemId) ?? [];
      const liability = types.length > 0 && types.every(isLiability);
      const totals = byItem.get(item.itemId);
      return {
        ...item,
        liability,
        points: totals ? toPoints(totals, liability ? -1 : 1) : [],
      };
    }),
  };
}
