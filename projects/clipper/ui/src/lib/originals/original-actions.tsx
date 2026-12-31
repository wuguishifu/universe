'use client';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Spinner,
} from '@libs/web-ui';

import { useOpenExternal } from '../providers/clipper-ui-provider';

import { type DeleteOriginalCopy, deleteOriginalCopy } from './delete-original';
import { useDeleteOriginal, useDownloadOriginal } from './queries';

/** Saves the original, through the app's `openExternal` (or by going to its URL). */
export function useSaveOriginal(clipId: string) {
  const download = useDownloadOriginal(clipId, useOpenExternal());
  return { ...download, save: () => download.mutate() };
}

/**
 * Asks before deleting the original without cutting it, then deletes it. `copy` says what that
 * means where it's asked, when that's a cut's page.
 */
export function DeleteOriginalDialog({
  clipId,
  aiCutCount = 0,
  copy = deleteOriginalCopy(aiCutCount),
  open,
  onOpenChange,
  onDeleted,
}: {
  clipId: string;
  /** How many AI cuts it has left, for the default `copy`. */
  aiCutCount?: number;
  copy?: DeleteOriginalCopy;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted?: () => void;
}) {
  const remove = useDeleteOriginal(clipId);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        // It stays open while the delete is going, to show how it went.
        if (remove.isPending) return;
        if (next) remove.reset();
        onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{copy.title}</AlertDialogTitle>
          <AlertDialogDescription>{copy.description}</AlertDialogDescription>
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
              // The dialog closes itself on a click; this one closes once the original is gone.
              event.preventDefault();
              remove.mutate(undefined, {
                onSuccess: () => {
                  onOpenChange(false);
                  onDeleted?.();
                },
              });
            }}
          >
            {remove.isPending && <Spinner />}
            {copy.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
