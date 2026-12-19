'use client';

import { useEffect } from 'react';

import { formatCount } from '@libs/photos-library-client';
import { useUploads } from '@libs/photos-library-web';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@libs/web-ui';
import { useThreadUploads } from '@projects/memories-client';

/**
 * Puts what's uploaded for a thread into it, from any page, for as long as the upload queue is there.
 * Only shows anything when that fails.
 */
export function ThreadUploads() {
  const { pending, failed, retry, dismiss } = useThreadUploads(useUploads());

  // The upload queue asks while files are sending; this is for the moment after.
  useEffect(() => {
    if (!pending) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [pending]);

  const titles = [...new Set(failed.map((upload) => upload.threadTitle))];
  return (
    <AlertDialog
      open={failed.length > 0}
      onOpenChange={(open) => !open && dismiss()}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {formatCount(failed.length, 'upload')} didn&apos;t make it into{' '}
            {titles.length === 1 ? titles[0] : 'their threads'}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {failed.length === 1 ? "It's" : "They're"} in your library, so
            nothing has to be uploaded again.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Leave them there</AlertDialogCancel>
          <AlertDialogAction
            onClick={(event) => {
              // Closing it would leave them.
              event.preventDefault();
              retry();
            }}
          >
            Try again
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
