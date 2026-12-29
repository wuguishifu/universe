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
  Spinner,
} from '@libs/web-ui';

import { useClipperUi } from '../providers/clipper-ui-provider';

import { useDeleteCut } from './queries';

/** Deletes the cut for good, once the owner confirms, and goes back to the library. */
export function DeleteCutButton({
  cutId,
  title,
}: {
  cutId: string;
  title: string;
}) {
  const { routes, useNavigate } = useClipperUi();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const remove = useDeleteCut(cutId);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        // It stays open while the delete is going, to show how it went.
        if (remove.isPending) return;
        if (next) remove.reset();
        setOpen(next);
      }}
    >
      <AlertDialogTrigger asChild>
        <Button variant="outline" size="sm" className="self-start">
          <Trash2Icon />
          Delete
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this clip?</AlertDialogTitle>
          <AlertDialogDescription>
            &ldquo;{title}&rdquo; is deleted for good, and its link stops
            working. This can&apos;t be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.error && (
          <p className="text-sm text-destructive">{remove.error.message}</p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={remove.isPending}>
            Cancel
          </AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={remove.isPending}
            onClick={(event) => {
              // The dialog closes itself on a click; this one closes once the clip is gone.
              event.preventDefault();
              remove.mutate(undefined, {
                onSuccess: () => navigate(routes.library, { replace: true }),
              });
            }}
          >
            {remove.isPending && <Spinner />}
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
