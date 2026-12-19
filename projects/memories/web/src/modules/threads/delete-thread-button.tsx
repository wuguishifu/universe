'use client';

import { Trash2Icon } from 'lucide-react';
import { useState } from 'react';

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
  describeThreadError,
  threadTitle,
  useDeleteThread,
} from '@projects/memories-client';
import type { Thread } from '@projects/memories-contracts';

/** Deletes a thread, and none of what's in it, once it's confirmed. */
export function DeleteThreadButton({
  thread,
  onDeleted,
}: {
  thread: Thread;
  onDeleted: () => void;
}) {
  const remove = useDeleteThread(thread.id);
  const [open, setOpen] = useState(false);
  const isEmpty = thread.screenshots.length + thread.context.length === 0;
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
        <Button variant="outline" size="lg" aria-label="Delete thread">
          <Trash2Icon />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete {threadTitle(thread)}?</AlertDialogTitle>
          <AlertDialogDescription>
            {isEmpty
              ? "There's nothing in it."
              : "What's in it isn't deleted: it stays in your library, and in any albums it's in. The thread's order and note are gone for good."}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {describeThreadError(remove.error)}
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
              remove.mutate(undefined, { onSuccess: onDeleted });
            }}
          >
            {remove.isPending ? 'Deleting…' : 'Delete thread'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
