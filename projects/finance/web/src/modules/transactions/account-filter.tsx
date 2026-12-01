'use client';

import { cn } from 'cn';
import { usePathname, useRouter } from 'next/navigation';
import { useTransition } from 'react';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@libs/web-ui';

/** Radix Select reserves the empty string, so "all accounts" needs its own value. */
const ALL_ACCOUNTS = '__all__';

/** Picks the account to show transactions for, through the URL so the page loads it. */
export function AccountFilter({
  accounts,
  value,
}: {
  accounts: { accountId: string; label: string }[];
  value: string | undefined;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();

  return (
    <Select
      value={value ?? ALL_ACCOUNTS}
      disabled={pending}
      onValueChange={(account) => {
        startTransition(() =>
          router.push(
            account === ALL_ACCOUNTS
              ? pathname
              : `${pathname}?account=${encodeURIComponent(account)}`,
          ),
        );
      }}
    >
      <SelectTrigger
        aria-label="Account"
        size="sm"
        className={cn(pending && 'opacity-60')}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_ACCOUNTS}>All accounts</SelectItem>
        {accounts.map(({ accountId, label }) => (
          <SelectItem key={accountId} value={accountId}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
