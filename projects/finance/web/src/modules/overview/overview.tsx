'use client';

import { TriangleAlertIcon } from 'lucide-react';
import Link from 'next/link';
import { useMemo, useState } from 'react';

import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Skeleton,
} from '@libs/web-ui';
import type {
  History,
  Overview as OverviewData,
} from '@projects/finance-contracts';

import { describeChange } from '../charts/change';
import { HistoryChart } from '../charts/history-chart';
import { RangePicker } from '../charts/range-picker';
import { DEFAULT_RANGE, inRange, type RangeKey } from '../charts/ranges';
import {
  formatDay,
  formatMoney,
  formatPercent,
  formatRelative,
} from '../format';
import { PageHeader } from '../layout/page-header';
import { PagePlaceholder } from '../layout/page-placeholder';
import { useNow } from '../use-now';

import { RefreshButton } from './refresh-button';
import { StatTile } from './stat-tile';
import {
  type Group,
  needsAttention,
  summarize,
  TOTAL_CURRENCY,
} from './summarize';

const money = (amount: number) =>
  formatMoney(amount, TOTAL_CURRENCY, { cents: false });

/**
 * The home page: net worth, a tile per kind of account, and net worth over time. The details are
 * on Accounts and Transactions. The data comes from finance-service through the page's server
 * component, which loads it again after a refresh.
 */
export function Overview({
  overview,
  history,
}: {
  overview: OverviewData;
  history: History;
}) {
  const now = useNow();
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [range, setRange] = useState<RangeKey>(DEFAULT_RANGE);

  const summary = useMemo(() => summarize(overview.accounts), [overview]);
  const attention = useMemo(
    () => needsAttention(overview.items, now),
    [overview, now],
  );
  const lastSyncedAt = overview.items.reduce<number | null>(
    (latest, item) =>
      item.lastSyncedAt && (!latest || item.lastSyncedAt > latest)
        ? item.lastSyncedAt
        : latest,
    null,
  );
  const hasItems = overview.items.length > 0;

  return (
    <>
      <PageHeader title="Overview">
        {lastSyncedAt && (
          <span className="text-xs text-muted-foreground">
            Updated {formatRelative(lastSyncedAt, now)}
          </span>
        )}
        {hasItems && <RefreshButton onError={setRefreshError} />}
      </PageHeader>

      <div className="mx-auto w-full max-w-5xl space-y-6 p-6">
        {!hasItems ? (
          <EmptyState />
        ) : (
          <>
            {(attention.length > 0 || refreshError) && (
              <Alerts
                messages={[
                  ...(refreshError ? [refreshError] : []),
                  ...attention.map(({ message }) => message),
                ]}
              />
            )}

            <section aria-label="Net worth" className="space-y-1">
              <p className="text-sm text-muted-foreground">Net worth</p>
              <p className="text-5xl font-semibold tracking-tight">
                {money(summary.netWorth)}
              </p>
              <p className="text-sm text-muted-foreground tabular-nums">
                {money(summary.assets)} in assets · {money(summary.liabilities)}{' '}
                owed
                {summary.excludedCount > 0 &&
                  ` · ${summary.excludedCount} account${summary.excludedCount === 1 ? '' : 's'} not counted (no balance, or not in ${TOTAL_CURRENCY})`}
              </p>
            </section>

            <section
              aria-label="Totals by kind of account"
              className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
            >
              <GroupTile group={summary.byKey.cash} />
              <GroupTile group={summary.byKey.investments} />
              <GroupTile
                group={summary.byKey.credit}
                label="Credit card debt"
                detail={
                  summary.creditUtilization !== null
                    ? `${formatPercent(summary.creditUtilization)} of limits used`
                    : undefined
                }
              />
              <GroupTile group={summary.byKey.loans} label="Loans" />
            </section>

            <NetWorthHistory
              points={history.netWorth}
              range={range}
              onRangeChange={setRange}
            />

            <p className="text-xs text-muted-foreground">
              Balances are as of Plaid&apos;s last update from each institution,
              usually within the last few hours. They refresh here every 6
              hours, or when you press Refresh. Each account&apos;s balance over
              time is under{' '}
              <Link href="/accounts" className="underline underline-offset-4">
                Accounts
              </Link>
              .
            </p>
          </>
        )}
      </div>
    </>
  );
}

function NetWorthHistory({
  points,
  range,
  onRangeChange,
}: {
  points: History['netWorth'];
  range: RangeKey;
  onRangeChange: (range: RangeKey) => void;
}) {
  const shown = useMemo(
    () => inRange(points, range, points[points.length - 1]?.date),
    [points, range],
  );
  const change = describeChange(shown, (date) => formatDay(date));

  return (
    <section aria-label="Net worth over time" className="space-y-3">
      <RangePicker value={range} onChange={onRangeChange} />
      <Card>
        <CardHeader>
          <CardTitle>Net worth over time</CardTitle>
          <CardDescription className="tabular-nums">
            {change ??
              'Recorded once a day from your balances, starting when you linked.'}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <HistoryChart points={shown} label="Net worth" height={240} />
        </CardContent>
      </Card>
    </section>
  );
}

function GroupTile({
  group,
  label,
  detail,
}: {
  group: Group;
  label?: string;
  detail?: string;
}) {
  const count = group.accounts.length;
  return (
    <StatTile
      label={label ?? (group.liability ? `${group.label} owed` : group.label)}
      value={money(group.total)}
      muted={count === 0}
      detail={
        detail ??
        (count === 0
          ? 'No accounts'
          : `${count} account${count === 1 ? '' : 's'}`)
      }
    />
  );
}

function Alerts({ messages }: { messages: string[] }) {
  return (
    <Card className="border-destructive/40 py-4">
      <CardContent className="flex gap-3 px-4">
        <TriangleAlertIcon className="mt-0.5 size-4 shrink-0 text-destructive" />
        <div className="space-y-1 text-sm">
          <p className="font-medium">Needs attention</p>
          <ul className="space-y-0.5 text-muted-foreground">
            {messages.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
          <p className="text-muted-foreground">
            Reconnecting isn&apos;t built yet: disconnect it and link it again
            in{' '}
            <Link href="/settings" className="underline underline-offset-4">
              Settings
            </Link>
            .
          </p>
        </div>
      </CardContent>
    </Card>
  );
}

function EmptyState() {
  return (
    <div className="rounded-lg border border-dashed p-10 text-center">
      <p className="font-medium">Nothing linked yet</p>
      <p className="mt-1 text-sm text-muted-foreground">
        Link a bank, credit card or brokerage to see balances here.
      </p>
      <Button asChild className="mt-4">
        <Link href="/settings">Go to Settings</Link>
      </Button>
    </div>
  );
}

/** While the page loads, and in place of it if loading fails. */
export function OverviewPlaceholder({ error }: { error?: string }) {
  return (
    <PagePlaceholder title="Overview" error={error}>
      <OverviewSkeleton />
    </PagePlaceholder>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-12 w-64" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
      <Skeleton className="h-80" />
    </div>
  );
}
