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

import { useClipperUi } from '../providers/clipper-ui-provider';

import { useDeleteOriginal, useDownloadOriginal } from './queries';

/** Saves the original, through the app's `openExternal` (or by going to its URL). */
export function useSaveOriginal(clipId: string) {
  const { openExternal } = useClipperUi();
  const download = useDownloadOriginal(clipId);
  return {
    ...download,
    save: () =>
      download.mutate(undefined, {
        onSuccess: (url) =>
          openExternal ? openExternal(url) : window.location.assign(url),
      }),
  };
}

/** Asks before deleting the original without cutting it, then deletes it. */
export function DeleteOriginalDialog({
  clipId,
  aiCutCount,
  open,
  onOpenChange,
  onDeleted,
}: {
  clipId: string;
  aiCutCount: number;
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
          <AlertDialogTitle>Delete this original?</AlertDialogTitle>
          <AlertDialogDescription>
            The uploaded recording is deleted from Clips without a cut, so it
            can&apos;t be cut by hand anymore.{' '}
            {aiCutCount > 0 &&
              `The ${aiCutCount === 1 ? 'clip' : `${aiCutCount} clips`} Clipper cut from it ${aiCutCount === 1 ? 'stays' : 'stay'}.`}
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
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
