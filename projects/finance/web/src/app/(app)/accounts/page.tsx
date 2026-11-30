import type { Metadata } from 'next';
import { Suspense } from 'react';

import {
  Accounts,
  AccountsPlaceholder,
} from '../../../modules/accounts/accounts';
import {
  loadHistory,
  loadOverview,
} from '../../../modules/finance-service/call';

export const metadata: Metadata = { title: 'Accounts · Finance' };

export default function AccountsPage() {
  return (
    <Suspense fallback={<AccountsPlaceholder />}>
      <LoadedAccounts />
    </Suspense>
  );
}

async function LoadedAccounts() {
  const [overview, history] = await Promise.all([
    loadOverview(),
    loadHistory(),
  ]);
  if (!overview.ok) return <AccountsPlaceholder error={overview.message} />;
  if (!history.ok) return <AccountsPlaceholder error={history.message} />;
  return <Accounts overview={overview.overview} history={history.history} />;
}
