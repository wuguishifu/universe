'use client';

import { HeartIcon, HeartOffIcon } from 'lucide-react';
import { useState } from 'react';

import { AlertDialog, Button } from '@libs/web-ui';
import {
  describeFavoriteError,
  describeFavoriting,
  type Favoriting,
  useFavorites,
  useSetFavorites,
} from '@projects/memories-client';
import type { SelectableItem } from '@projects/memories-contracts';

import { ConfirmItemsContent } from '../items/confirm-items-button';

/**
 * Makes the selected items favorites, or if they all are, not. It does it at once, unless some have to
 * be left out: then it says so first.
 */
export function FavoriteItemsButton({
  items,
  onDone,
}: {
  items: SelectableItem[];
  onDone: () => void;
}) {
  const favorites = useFavorites();
  const setFavorites = useSetFavorites();
  const [open, setOpen] = useState(false);
  /** What was clicked, until it's done: which of them are favorites changes as it goes. */
  const [started, setStarted] = useState<Favoriting | null>(null);
  const plan = started ?? (favorites && describeFavoriting(items, favorites));
  const label = plan?.favorite === false ? 'Unfavorite' : 'Favorite';
  const Icon = plan?.favorite === false ? HeartOffIcon : HeartIcon;

  const run = async ({ itemIds, favorite }: Favoriting) => {
    try {
      await setFavorites.mutateAsync({ itemIds, favorite });
    } catch {
      // To say why, and try again.
      setOpen(true);
      return;
    }
    onDone();
  };

  return (
    <>
      <Button
        variant="outline"
        disabled={!plan || setFavorites.isPending}
        onClick={() => {
          if (!plan) return;
          setFavorites.reset();
          setStarted(plan);
          if (plan.asks) setOpen(true);
          else void run(plan);
        }}
      >
        <Icon data-icon="inline-start" />
        <span className="max-lg:sr-only">{label}</span>
      </Button>
      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          if (next || setFavorites.isPending) return;
          setOpen(false);
          setStarted(null);
        }}
      >
        <ConfirmItemsContent
          label={label}
          busyLabel="Saving…"
          variant="default"
          plan={plan}
          busy={setFavorites.isPending}
          error={
            setFavorites.error && describeFavoriteError(setFavorites.error)
          }
          onConfirm={() => plan && void run(plan)}
        />
      </AlertDialog>
    </>
  );
}
