'use client';

import { RefreshCwIcon } from 'lucide-react';
import { useState } from 'react';

import { Button } from '@libs/web-ui';

import { syncAccounts } from '../connections/actions';

/**
 * Asks finance-service to sync now; the action then refreshes the page with the new balances. This
 * only reports failures the items don't record (Plaid ones show on the item).
 */
export function RefreshButton({
  onError,
}: {
  onError: (message: string | null) => void;
}) {
  const [pending, setPending] = useState(false);

  const refresh = async () => {
    setPending(true);
    onError(null);
    let result;
    try {
      result = await syncAccounts();
    } catch {
      // The request didn't get through (e.g. offline).
      onError("Couldn't reach the server. Try again.");
      return;
    } finally {
      setPending(false);
    }
    if (!result.ok) {
      onError(result.message);
      return;
    }
    const failed = result.items.filter(
      (item) => !item.ok && item.errorCode === 'SYNC_FAILED',
    );
    if (failed.length) {
      onError(
        `Couldn't refresh ${failed
          .map((item) => item.institutionName ?? item.itemId)
          .join(', ')}.`,
      );
    }
  };

  return (
    <Button variant="outline" size="sm" disabled={pending} onClick={refresh}>
      <RefreshCwIcon className={pending ? 'animate-spin' : undefined} />
      Refresh
    </Button>
  );
}
