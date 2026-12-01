'use client';

import { useState } from 'react';

import { completeUpdate, createUpdateLinkToken } from './actions';
import { openPlaidLink } from './plaid-link';

export type ItemUpdateState =
  | { state: 'idle' }
  | { state: 'updating'; accountSelection: boolean }
  | { state: 'error'; message: string };

/**
 * Runs Plaid Link in update mode for one item: `start(false)` reconnects it (fixes a broken login or
 * renews expiring consent), `start(true)` also lets the user choose which accounts it shares. Link
 * keeps the item's access token, so on success there's nothing to exchange: finance-service just
 * reloads the item and syncs it, and the action refreshes the page.
 */
export function useItemUpdate(itemId: string) {
  const [status, setStatus] = useState<ItemUpdateState>({ state: 'idle' });

  const fail = (message: string) => setStatus({ state: 'error', message });
  const failWith = (error: unknown) =>
    fail(error instanceof Error ? error.message : String(error));

  const start = async (accountSelection: boolean) => {
    setStatus({ state: 'updating', accountSelection });
    // Actions reject when the request doesn't get through (e.g. offline): catch those too, so the
    // buttons don't stay disabled.
    try {
      const token = await createUpdateLinkToken({ itemId, accountSelection });
      if (!token.ok) {
        fail(token.message);
        return;
      }

      await openPlaidLink(token.linkToken, {
        onSuccess: async () => {
          try {
            const result = await completeUpdate(itemId);
            if (!result.ok) fail(result.message);
            else if (result.sync.ok) setStatus({ state: 'idle' });
            else if (result.sync.errorCode === 'SYNC_FAILED') {
              fail("Reconnected, but the refresh after it didn't finish.");
            } else {
              fail(`Plaid still reports ${result.sync.errorCode}.`);
            }
          } catch (error) {
            failWith(error);
          }
        },
        onExit: (error) =>
          error
            ? fail(error.display_message ?? error.error_message)
            : setStatus({ state: 'idle' }),
      });
    } catch (error) {
      failWith(error);
    }
  };

  return { status, start };
}
