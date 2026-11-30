'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useTransition } from 'react';

import { cn } from '@libs/web-ui';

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
    <select
      aria-label="Account"
      value={value ?? ''}
      disabled={pending}
      onChange={(event) => {
        const account = event.target.value;
        startTransition(() =>
          router.push(
            account
              ? `${pathname}?account=${encodeURIComponent(account)}`
              : pathname,
          ),
        );
      }}
      className={cn(
        'h-8 rounded-md border bg-background px-2 text-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden',
        pending && 'opacity-60',
      )}
    >
      <option value="">All accounts</option>
      {accounts.map(({ accountId, label }) => (
        <option key={accountId} value={accountId}>
          {label}
        </option>
      ))}
    </select>
  );
}
