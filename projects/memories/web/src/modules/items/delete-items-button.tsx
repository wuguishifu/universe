'use client';

import { Trash2Icon } from 'lucide-react';
import { useRef, useState } from 'react';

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
  // How many have left since the dialog opened, and `onRemoved` from before they did: it counts from
  // the album's total, which is refetched while the dialog's still open.
  const left = useRef({ count: 0, onRemoved });
  const deleteItems = useDeleteItems(album.id, (deleted) => {
    left.current.count += deleted;
  });
  const { itemIds, title, body } = describeDeletion(items);
  const deleting = deleteItems.isPending;

  const finish = () => left.current.onRemoved(left.current.count);

  const confirm = async () => {
    try {
      await deleteItems.mutateAsync(itemIds);
    } catch {
      // The dialog stays open, saying why.
      return;
    }
    finish();
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (deleting) return;
        setOpen(next);
        if (next) {
          deleteItems.reset();
          left.current = { count: 0, onRemoved };
        } else if (left.current.count > 0) {
          // It failed partway: what did go isn't here to select anymore.
          finish();
        }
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
