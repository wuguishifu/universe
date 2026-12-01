'use client';

import { RefreshCcwDotIcon } from 'lucide-react';

import { Button, Spinner } from '@libs/web-ui';

import { useItemUpdate } from './use-item-update';

/** Reconnects one item through Link's update mode, with any error beside it. */
export function ReconnectButton({
  itemId,
  name,
}: {
  itemId: string;
  name: string;
}) {
  const { status, start } = useItemUpdate(itemId);
  const pending = status.state === 'updating';

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Button
        variant="outline"
        size="xs"
        disabled={pending}
        aria-label={`Reconnect ${name}`}
        onClick={() => start(false)}
      >
        {pending ? <Spinner /> : <RefreshCcwDotIcon />}
        Reconnect
      </Button>
      {status.state === 'error' && (
        <span className="text-xs">{status.message}</span>
      )}
    </span>
  );
}
