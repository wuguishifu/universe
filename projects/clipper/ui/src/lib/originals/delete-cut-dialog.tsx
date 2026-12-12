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

import { useDeleteLocalCut } from '../local/queries';
import { useDeleteCut } from '../share/queries';

import { formatCutRange, type TimelineCut } from './view';

/**
 * Asks before deleting a cut from its original's timeline, saying which one and where it is, then
 * deletes it as the library does: from the service, or (`local`) from the device. It's open while
 * there's a `cut`, and stays open while the delete is going, to show how it went.
 */
export function DeleteCutDialog({
  cut,
  local,
  onClose,
}: {
  cut: TimelineCut | null;
  local: boolean;
  onClose: () => void;
}) {
  if (!cut) return null;
  // Keyed by the cut, so another cut starts with its own delete, not the last one's outcome.
  return local ? (
    <DeleteLocal key={cut.id} cut={cut} onClose={onClose} />
  ) : (
    <DeleteUploaded key={cut.id} cut={cut} onClose={onClose} />
  );
}

function DeleteUploaded({
  cut,
  onClose,
}: {
  cut: TimelineCut;
  onClose: () => void;
}) {
  const remove = useDeleteCut(cut.id);
  return (
    <ConfirmDelete
      cut={cut}
      consequence="It and its transcript are deleted for good, and its link stops working."
      pending={remove.isPending}
      error={remove.error}
      onConfirm={() => remove.mutate(undefined, { onSuccess: onClose })}
      onClose={onClose}
    />
  );
}

function DeleteLocal({
  cut,
  onClose,
}: {
  cut: TimelineCut;
  onClose: () => void;
}) {
  const remove = useDeleteLocalCut(cut.id);
  return (
    <ConfirmDelete
      cut={cut}
      consequence="Its file is deleted from this device."
      pending={remove.isPending}
      error={remove.error}
      onConfirm={() => remove.mutate(undefined, { onSuccess: onClose })}
      onClose={onClose}
    />
  );
}

function ConfirmDelete({
  cut,
  consequence,
  pending,
  error,
  onConfirm,
  onClose,
}: {
  cut: TimelineCut;
  consequence: string;
  pending: boolean;
  error: Error | null;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <AlertDialog
      open
      onOpenChange={(next) => {
        if (!next && !pending) onClose();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this cut?</AlertDialogTitle>
          <AlertDialogDescription>
            &ldquo;{cut.title}&rdquo;, {formatCutRange(cut)} of this original.{' '}
            {consequence} The original isn&apos;t touched. This can&apos;t be
            undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p className="text-sm text-destructive">{error.message}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending}
            onClick={(event) => {
              // The dialog closes itself on a click; this one closes once the cut is gone.
              event.preventDefault();
              onConfirm();
            }}
          >
            {pending && <Spinner />}
            Delete cut
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
