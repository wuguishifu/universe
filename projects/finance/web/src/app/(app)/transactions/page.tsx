import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';

import {
  Button,
  Empty,
  EmptyDescription,
  EmptyHeader,
  Skeleton,
} from '@libs/web-ui';

import {
  loadOverview,
  loadTransactions,
} from '../../../modules/finance-service/call';
import { PageHeader } from '../../../modules/layout/page-header';
import { PagePlaceholder } from '../../../modules/layout/page-placeholder';
import { AccountFilter } from '../../../modules/transactions/account-filter';
import { TransactionList } from '../../../modules/transactions/transaction-list';

export const metadata: Metadata = { title: 'Transactions · Finance' };

const PAGE_SIZE = 50;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const single = (value: string | string[] | undefined) =>
  typeof value === 'string' && value ? value : undefined;

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: SearchParams;
}) {
  const params = await searchParams;
  const account = single(params.account);
  const cursor = single(params.cursor);

  return (
    <Suspense
      key={`${account}:${cursor}`}
      fallback={
        <PagePlaceholder title="Transactions">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-96" />
        </PagePlaceholder>
      }
    >
      <LoadedTransactions account={account} cursor={cursor} />
    </Suspense>
  );
}

async function LoadedTransactions({
  account,
  cursor,
}: {
  account: string | undefined;
  cursor: string | undefined;
}) {
  const [overview, transactions] = await Promise.all([
    loadOverview(),
    loadTransactions({ limit: PAGE_SIZE, cursor, accountId: account }),
  ]);
  if (!overview.ok) {
    return <PagePlaceholder title="Transactions" error={overview.message} />;
  }
  if (!transactions.ok) {
    return (
      <PagePlaceholder title="Transactions" error={transactions.message} />
    );
  }

  // Only bank and credit items have transactions.
  const bankItems = new Set(
    overview.overview.items
      .filter((item) => item.kind === 'bank')
      .map((item) => item.itemId),
  );
  const accounts = overview.overview.accounts
    .filter((a) => bankItems.has(a.itemId))
    .map((a) => ({
      accountId: a.accountId,
      label: [a.institutionName, a.name, a.mask && `••${a.mask}`]
        .filter(Boolean)
        .join(' · '),
    }));
  const { transactions: list, nextCursor } = transactions.page;
  const withAccount = (params: Record<string, string>) =>
    `/transactions?${new URLSearchParams({
      ...(account && { account }),
      ...params,
    }).toString()}`;

  return (
    <>
      <PageHeader title="Transactions" />
      <div className="mx-auto w-full max-w-3xl space-y-6 p-6">
        <AccountFilter accounts={accounts} value={account} />

        {list.length === 0 ? (
          <Empty className="border">
            <EmptyHeader>
              <EmptyDescription>
                {cursor
                  ? 'No older transactions.'
                  : bankItems.size === 0
                    ? 'Link a bank or credit card in Settings to see transactions.'
                    : 'No transactions yet. Plaid takes a few minutes to pull them after linking; they arrive with the next sync.'}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <TransactionList transactions={list} />
        )}

        {(cursor || nextCursor) && (
          <nav aria-label="Pages" className="flex justify-between gap-2">
            {cursor ? (
              <Button variant="outline" size="sm" asChild>
                <Link href={withAccount({})}>Newest</Link>
              </Button>
            ) : (
              <span />
            )}
            {nextCursor && (
              <Button variant="outline" size="sm" asChild>
                <Link href={withAccount({ cursor: nextCursor })}>Older</Link>
              </Button>
            )}
          </nav>
        )}
      </div>
    </>
  );
}
