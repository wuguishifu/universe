'use client';

import { useState } from 'react';

import {
  Alert,
  AlertDescription,
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
  Spinner,
} from '@libs/web-ui';
import type { ItemSummary } from '@projects/finance-contracts';

import { removeItem } from './actions';

const KIND_LABELS: Record<ItemSummary['kind'], string> = {
  bank: 'Bank & credit',
  investments: 'Investments',
};

const STATUS_LABELS: Record<Exclude<ItemSummary['status'], 'ok'>, string> = {
  login_required: 'Needs reconnecting',
  pending_expiration: 'Access expiring soon',
  error: 'Error',
};

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

export function ConnectionRow({ item }: { item: ItemSummary }) {
  const name =
    item.institutionName ?? item.institutionId ?? 'Unknown institution';

  return (
    <Item role="listitem">
      <ItemContent className="min-w-0 gap-0.5">
        <ItemTitle className="block max-w-full truncate">{name}</ItemTitle>
        <ItemDescription className="truncate text-xs">
          {KIND_LABELS[item.kind]} · linked {dateFormat.format(item.linkedAt)}
          {item.status !== 'ok' && (
            <span className="text-destructive">
              {' '}
              · {STATUS_LABELS[item.status]}
              {item.errorCode && ` (${item.errorCode})`}
            </span>
          )}
        </ItemDescription>
      </ItemContent>
      <ItemActions>
        <DisconnectButton itemId={item.itemId} name={name} />
      </ItemActions>
    </Item>
  );
}

function DisconnectButton({ itemId, name }: { itemId: string; name: string }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const disconnect = async () => {
    setPending(true);
    setError(null);
    const result = await removeItem(itemId);
    setPending(false);
    // On success the action refreshes the page, which drops the row.
    if (result.ok) setOpen(false);
    else setError(result.message);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        setOpen(next);
        setError(null);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm">
          Disconnect
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Disconnect {name}?</DialogTitle>
          <DialogDescription>
            This removes the login at Plaid, which stops billing for it. To get
            it back you&apos;ll have to link it again.
          </DialogDescription>
        </DialogHeader>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DialogFooter>
          <DialogClose asChild>
            <Button variant="outline" disabled={pending}>
              Cancel
            </Button>
          </DialogClose>
          <Button variant="destructive" disabled={pending} onClick={disconnect}>
            {pending && <Spinner />}
            Disconnect
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
