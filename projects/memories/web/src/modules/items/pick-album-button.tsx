'use client';

import type { UseMutationResult } from '@tanstack/react-query';
import type { LucideIcon } from 'lucide-react';
import { useState } from 'react';

import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@libs/web-ui';
import type { Album } from '@projects/memories-contracts';

import { AlbumPicker } from './album-picker';
import type { useChangedCount } from './use-changed-count';

/** A button that puts the selected items in an album picked from a list. */
export function PickAlbumButton<TResult>({
  Icon,
  label,
  except,
  plan,
  action,
  describeLeft,
  describeError,
  changed,
}: {
  Icon: LucideIcon;
  label: string;
  /** An album that can't be picked: the one they're in. */
  except?: string;
  /** What it would do, and to which items (none: there's only why). */
  plan: { itemIds: string[]; title: string; body: string };
  action: UseMutationResult<
    TResult,
    Error,
    { itemIds: string[]; toAlbumId: string }
  >;
  /** What to say about items the album had already, if it had any. */
  describeLeft: (
    result: TResult,
    to: Album,
  ) => { title: string; body: string } | null;
  describeError: (error: unknown) => string;
  changed: ReturnType<typeof useChangedCount>;
}) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Album | null>(null);
  const left = action.data && target ? describeLeft(action.data, target) : null;

  const pick = async (to: Album) => {
    setTarget(to);
    try {
      const result = await action.mutateAsync({
        itemIds: plan.itemIds,
        toAlbumId: to.id,
      });
      // Otherwise the dialog stays to say what the album had, and closing it is what finishes.
      if (!describeLeft(result, to)) changed.finish();
    } catch {
      // The dialog stays open, saying why.
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (action.isPending) return;
        setOpen(next);
        if (next) {
          action.reset();
          changed.start();
        } else if (action.data || changed.any()) {
          // Also when it failed partway: some did change.
          changed.finish();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <Icon data-icon="inline-start" />
          <span className="max-lg:sr-only">{label}</span>
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{left?.title ?? plan.title}</DialogTitle>
          <DialogDescription>{left?.body ?? plan.body}</DialogDescription>
        </DialogHeader>
        {action.error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {describeError(action.error)}
          </p>
        )}
        {left || plan.itemIds.length === 0 ? (
          <DialogFooter>
            <DialogClose asChild>
              <Button>OK</Button>
            </DialogClose>
          </DialogFooter>
        ) : (
          <AlbumPicker
            except={except}
            picked={action.isPending ? target?.id : undefined}
            onPick={(to) => void pick(to)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
