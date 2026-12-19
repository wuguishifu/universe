'use client';

import type { UseMutationResult } from '@tanstack/react-query';
import type { LucideIcon } from 'lucide-react';
import type { ComponentProps } from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
  Button,
  Spinner,
} from '@libs/web-ui';

import type { useChangedCount } from './use-changed-count';

/** A button for the selected items that asks before it does anything, and says why if it can't. */
export function ConfirmItemsButton({
  Icon,
  label,
  busyLabel,
  variant,
  open,
  setOpen,
  plan,
  action,
  describeError,
  changed,
}: {
  Icon: LucideIcon;
  label: string;
  /** While it's going, e.g. "Deleting…". */
  busyLabel: string;
  variant: ComponentProps<typeof Button>['variant'];
  open: boolean;
  setOpen: (open: boolean) => void;
  /** What it would do, and to which items (none: there's only why). Undefined until that's known. */
  plan: { itemIds: string[]; title: string; body: string } | undefined;
  action: UseMutationResult<void, Error, string[]>;
  describeError: (error: unknown) => string;
  changed: ReturnType<typeof useChangedCount>;
}) {
  const busy = action.isPending;
  const itemIds = plan?.itemIds ?? [];

  const confirm = async () => {
    try {
      await action.mutateAsync(itemIds);
    } catch {
      // The dialog stays open, saying why.
      return;
    }
    changed.finish();
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        setOpen(next);
        if (next) {
          action.reset();
          changed.start();
        } else if (changed.any()) {
          // It failed partway: what did go isn't here to select anymore.
          changed.finish();
        }
      }}
    >
      <AlertDialogTrigger asChild>
        <Button variant={variant}>
          <Icon data-icon="inline-start" />
          <span className="max-lg:sr-only">{label}</span>
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{plan?.title ?? label}</AlertDialogTitle>
          <AlertDialogDescription>
            {plan?.body ?? 'One moment…'}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {!plan && <Spinner className="mx-auto size-5 text-muted-foreground" />}
        {action.error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {describeError(action.error)}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>
            {plan && itemIds.length === 0 ? 'OK' : 'Cancel'}
          </AlertDialogCancel>
          {itemIds.length > 0 && (
            <AlertDialogAction
              variant={variant === 'destructive' ? 'destructive' : 'default'}
              disabled={busy}
              onClick={(event) => {
                // Open until it's done, or to say why it isn't.
                event.preventDefault();
                void confirm();
              }}
            >
              {busy ? busyLabel : label}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
