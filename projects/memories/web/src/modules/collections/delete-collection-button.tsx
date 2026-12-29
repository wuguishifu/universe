'use client';

import { Trash2Icon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { displayTitle } from '@libs/photos-library-client';
import { albumHref } from '@libs/photos-library-web';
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
} from '@libs/web-ui';
import {
  describeCollectionError,
  useDeleteCollection,
} from '@projects/memories-client';
import type { Collection } from '@projects/memories-contracts';

import { ALBUMS_PATH } from '../albums/paths';

/** Deletes a collection, and none of what's in it, once it's confirmed. */
export function DeleteCollectionButton({
  collection,
  setLeaving,
}: {
  collection: Collection;
  /** Whether it's being deleted, so its page waits instead of saying it's gone. */
  setLeaving: (leaving: boolean) => void;
}) {
  const router = useRouter();
  const remove = useDeleteCollection(collection);
  const [open, setOpen] = useState(false);
  const { album } = collection;

  const confirm = async () => {
    setLeaving(true);
    try {
      await remove.mutateAsync();
    } catch {
      setLeaving(false);
      // The dialog stays open, saying why.
      return;
    }
    // Replaced, so Back doesn't come to a collection that's gone.
    router.replace(albumHref(ALBUMS_PATH, album.slug));
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (remove.isPending) return;
        remove.reset();
        setOpen(next);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="lg" aria-label="Delete collection">
          <Trash2Icon />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {collection.title}?</AlertDialogTitle>
          <AlertDialogDescription>
            {collection.itemCount === 0
              ? "There's nothing in it."
              : `Only the grouping goes. What's in it stays in ${displayTitle(album.title)}.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {describeCollectionError(remove.error)}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={remove.isPending}
            onClick={(event) => {
              // Open until it's done, or to say why it isn't.
              event.preventDefault();
              void confirm();
            }}
          >
            {remove.isPending ? 'Deleting…' : 'Delete collection'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
