'use client';

import Link from 'next/link';
import { Fragment, useMemo, useState } from 'react';

import {
  Button,
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Empty,
  EmptyContent,
  EmptyHeader,
  EmptyTitle,
  ItemGroup,
  ItemSeparator,
  Skeleton,
} from '@libs/web-ui';
import type {
  Account,
  History,
  ItemSummary,
  Overview,
} from '@projects/finance-contracts';

import { describeChange } from '../charts/change';
import { HistoryChart } from '../charts/history-chart';
import { RangePicker } from '../charts/range-picker';
import { DEFAULT_RANGE, inRange, type RangeKey } from '../charts/ranges';
import { formatDay, formatMoney } from '../format';
import { PageHeader } from '../layout/page-header';
import { PagePlaceholder } from '../layout/page-placeholder';
import { GROUP_ORDER, groupOf, summarize } from '../overview/summarize';

import { AccountRow } from './account-row';

const KIND_LABELS: Record<ItemSummary['kind'], string> = {
  bank: 'Bank & credit',
  investments: 'Investments',
};

type ItemSeries = History['items'][number];

/**
 * Every connection with its value over time and its accounts' current balances. One range picker
 * scopes every chart, and they all end on the same day.
 */
export function Accounts({
  overview,
  history,
}: {
  overview: Overview;
  history: History;
}) {
  const [range, setRange] = useState<RangeKey>(DEFAULT_RANGE);
  const end = history.netWorth[history.netWorth.length - 1]?.date;

  const accountsByItem = useMemo(() => {
    const byItem = new Map<string, Account[]>();
    for (const account of overview.accounts) {
      byItem.set(account.itemId, [
        ...(byItem.get(account.itemId) ?? []),
        account,
      ]);
    }
    for (const accounts of byItem.values()) {
      accounts.sort(
        (a, b) =>
          GROUP_ORDER.indexOf(groupOf(a.type)) -
            GROUP_ORDER.indexOf(groupOf(b.type)) ||
          (b.current ?? 0) - (a.current ?? 0),
      );
    }
    return byItem;
  }, [overview.accounts]);
  const seriesByItem = useMemo(
    () => new Map(history.items.map((series) => [series.itemId, series])),
    [history.items],
  );

  return (
    <>
      <PageHeader title="Accounts" />
      <div className="mx-auto w-full max-w-5xl space-y-6 p-6">
        {overview.items.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyTitle>Nothing linked yet</EmptyTitle>
            </EmptyHeader>
            <EmptyContent>
              <Button asChild>
                <Link href="/settings">Go to Settings</Link>
              </Button>
            </EmptyContent>
          </Empty>
        ) : (
          <>
            <RangePicker value={range} onChange={setRange} />
            {overview.items.map((item) => (
              <ConnectionCard
                key={item.itemId}
                item={item}
                series={seriesByItem.get(item.itemId)}
                accounts={accountsByItem.get(item.itemId) ?? []}
                range={range}
                end={end}
              />
            ))}
          </>
        )}
      </div>
    </>
  );
}

function ConnectionCard({
  item,
  series,
  accounts,
  range,
  end,
}: {
  item: ItemSummary;
  series: ItemSeries | undefined;
  accounts: Account[];
  range: RangeKey;
  end: string | undefined;
}) {
  const name = item.institutionName ?? 'Unknown institution';
  const shown = useMemo(
    () => inRange(series?.points ?? [], range, end),
    [series, range, end],
  );
  // From the accounts it has now, not the chart's last point: history keeps removed accounts.
  const current = useMemo(() => {
    const summary = summarize(accounts);
    if (summary.excludedCount === accounts.length) return undefined;
    const owed = summary.groups.every((group) => group.liability);
    return owed
      ? { value: summary.liabilities, label: 'Owed' }
      : { value: summary.netWorth, label: 'Net value' };
  }, [accounts]);
  const change = describeChange(shown, (date) => formatDay(date));

  return (
    <Card>
      <CardHeader>
        <CardTitle>{name}</CardTitle>
        <CardDescription>
          {KIND_LABELS[item.kind]}
          {item.status !== 'ok' && (
            <span className="text-destructive">
              {' '}
              · Needs attention{item.errorCode && ` (${item.errorCode})`}
            </span>
          )}
        </CardDescription>
        {current && (
          <CardAction className="text-right">
            <p className="text-lg font-semibold">
              {formatMoney(current.value, 'USD', { cents: false })}
            </p>
            <p className="text-xs text-muted-foreground">{current.label}</p>
          </CardAction>
        )}
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="space-y-2">
          {change && (
            <p className="text-sm text-muted-foreground tabular-nums">
              {change}
            </p>
          )}
          <HistoryChart
            points={shown}
            label={`${name} ${series?.liability ? 'balance' : 'net value'}`}
            height={180}
          />
        </div>
        {accounts.length > 0 ? (
          <ItemGroup className="gap-0">
            {accounts.map((account, i) => (
              <Fragment key={account.accountId}>
                {i > 0 && <ItemSeparator className="my-0" />}
                <AccountRow account={account} showInstitution={false} />
              </Fragment>
            ))}
          </ItemGroup>
        ) : (
          <p className="text-sm text-muted-foreground">
            No accounts yet. They appear after the next sync.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

/** While the page loads, and in place of it if loading fails. */
export function AccountsPlaceholder({ error }: { error?: string }) {
  return (
    <PagePlaceholder title="Accounts" error={error}>
      <Skeleton className="h-8 w-40" />
      <Skeleton className="h-96" />
      <Skeleton className="h-96" />
    </PagePlaceholder>
  );
}
