'use client';

import { Trash2Icon } from 'lucide-react';
import { useState } from 'react';

import type { SelectedItems } from '@libs/photos-library-web';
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
  describeDeleteError,
  describeDeletion,
  useDeleteItems,
} from '@projects/memories-client';

/** Deletes the selected items for everyone, once it's confirmed. */
export function DeleteItemsButton({ album, items, onRemoved }: SelectedItems) {
  const [open, setOpen] = useState(false);
  const deleteItems = useDeleteItems(album.id);
  const { itemIds, title, body } = describeDeletion(items);
  const deleting = deleteItems.isPending;

  const confirm = async () => {
    try {
      await deleteItems.mutateAsync(itemIds);
    } catch {
      // The dialog stays open, saying why.
      return;
    }
    onRemoved(itemIds.length);
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (deleting) return;
        if (next) deleteItems.reset();
        setOpen(next);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button variant="destructive">
          <Trash2Icon data-icon="inline-start" />
          <span className="max-sm:sr-only">Delete</span>
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{body}</AlertDialogDescription>
        </AlertDialogHeader>
        {deleteItems.error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {describeDeleteError(deleteItems.error)}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>
            {itemIds.length > 0 ? 'Cancel' : 'OK'}
          </AlertDialogCancel>
          {itemIds.length > 0 && (
            <AlertDialogAction
              variant="destructive"
              disabled={deleting}
              onClick={(event) => {
                // Open until they're gone, or to say why they aren't.
                event.preventDefault();
                void confirm();
              }}
            >
              {deleting ? 'Deleting…' : 'Delete'}
            </AlertDialogAction>
          )}
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
