'use client';

import { Ungroup } from 'lucide-react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from '@libs/web-ui';
import {
  describeCollectionError,
  useUngroupItems,
} from '@projects/memories-client';
import type {
  AlbumItemSummary,
  Collection,
} from '@projects/memories-contracts';

import { useChangedCount } from '../items/use-changed-count';

/** Takes the selected items out of a collection. They stay in the album, so it doesn't ask. */
export function UngroupItemsButton({
  collection,
  items,
  onRemoved,
}: {
  collection: Collection;
  items: AlbumItemSummary[];
  onRemoved: (count: number) => void;
}) {
  const changed = useChangedCount(onRemoved);
  const ungroup = useUngroupItems(collection, changed.add);
  const run = async () => {
    changed.start();
    try {
      await ungroup.mutateAsync(items.map((item) => item.id));
    } catch {
      // The dialog says why.
      return;
    }
    changed.finish();
  };
  return (
    <>
      <Button
        variant="outline"
        disabled={ungroup.isPending}
        onClick={() => void run()}
      >
        <Ungroup data-icon="inline-start" />
        <span className="max-lg:sr-only">Ungroup</span>
      </Button>
      <AlertDialog
        open={ungroup.isError}
        onOpenChange={(open) => {
          if (open) return;
          ungroup.reset();
          // It failed partway: what did go isn't here to select anymore.
          if (changed.any()) changed.finish();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Couldn&apos;t ungroup {changed.any() ? 'all of them' : 'them'}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {describeCollectionError(ungroup.error)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction>OK</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
