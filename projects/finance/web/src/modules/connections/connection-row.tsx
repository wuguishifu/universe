'use client';

import { EllipsisIcon, ListChecksIcon, RefreshCcwDotIcon } from 'lucide-react';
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
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemTitle,
  Spinner,
} from '@libs/web-ui';
import type { ItemSummary } from '@projects/finance-contracts';

import {
  describeConsent,
  expiringConsentDays,
  needsReconnect,
} from '../overview/summarize';
import { useNow } from '../use-now';

import { removeItem } from './actions';
import { useItemUpdate } from './use-item-update';

const KIND_LABELS: Record<ItemSummary['kind'], string> = {
  bank: 'Bank & credit',
  investments: 'Investments',
};

const STATUS_LABELS: Record<Exclude<ItemSummary['status'], 'ok'>, string> = {
  login_required: 'Needs reconnecting',
  pending_expiration: 'Access expiring soon',
  error: 'Error',
};

// A fixed locale and time zone: this is server-rendered too, and the server's defaults aren't the
// browser's, so the date could change during hydration.
const dateFormat = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeZone: 'UTC',
});

export function ConnectionRow({
  item,
  renderedAt,
}: {
  item: ItemSummary;
  /** `Date.now()` on the server, for useNow. */
  renderedAt: number;
}) {
  const name =
    item.institutionName ?? item.institutionId ?? 'Unknown institution';
  const now = useNow(renderedAt);
  const { status: update, start } = useItemUpdate(item.itemId);
  const [disconnectOpen, setDisconnectOpen] = useState(false);
  const updating = update.state === 'updating';
  const reconnect = needsReconnect(item, now);
  const consentDays = expiringConsentDays(item, now);

  return (
    <Item role="listitem">
      <ItemContent className="min-w-0 gap-0.5">
        <ItemTitle className="block max-w-full truncate">{name}</ItemTitle>
        <ItemDescription className="truncate text-xs">
          {KIND_LABELS[item.kind]} · linked {dateFormat.format(item.linkedAt)}
          {item.status !== 'ok' ? (
            <span className="text-destructive">
              {' '}
              · {STATUS_LABELS[item.status]}
              {item.errorCode && ` (${item.errorCode})`}
            </span>
          ) : (
            consentDays !== null && (
              <span className="text-destructive">
                {' '}
                · Access {describeConsent(consentDays)}
              </span>
            )
          )}
        </ItemDescription>
        {update.state === 'error' && (
          <p role="alert" className="text-xs text-destructive">
            {update.message}
          </p>
        )}
      </ItemContent>
      <ItemActions>
        {reconnect && (
          <Button
            variant="outline"
            size="sm"
            disabled={updating}
            onClick={() => start(false)}
          >
            {updating && !update.accountSelection ? (
              <Spinner />
            ) : (
              <RefreshCcwDotIcon />
            )}
            Reconnect
          </Button>
        )}
        {/* Not modal, so the Disconnect dialog it opens gets focus back properly. */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              disabled={updating}
              aria-label={`More for ${name}`}
            >
              {updating && update.accountSelection ? (
                <Spinner />
              ) : (
                <EllipsisIcon />
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={() => start(true)}>
              <ListChecksIcon />
              Choose accounts
            </DropdownMenuItem>
            {!reconnect && (
              <DropdownMenuItem onSelect={() => start(false)}>
                <RefreshCcwDotIcon />
                Reconnect
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem
              variant="destructive"
              onSelect={() => setDisconnectOpen(true)}
            >
              Disconnect
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DisconnectDialog
          itemId={item.itemId}
          name={name}
          open={disconnectOpen}
          onOpenChange={setDisconnectOpen}
        />
      </ItemActions>
    </Item>
  );
}

function DisconnectDialog({
  itemId,
  name,
  open,
  onOpenChange: setOpen,
}: {
  itemId: string;
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const disconnect = async () => {
    setPending(true);
    setError(null);
    let result;
    try {
      result = await removeItem(itemId);
    } catch {
      // The request didn't get through (e.g. offline).
      setError("Couldn't reach the server. Try again.");
      return;
    } finally {
      setPending(false);
    }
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
