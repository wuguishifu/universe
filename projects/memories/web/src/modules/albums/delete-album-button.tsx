'use client';

import { Trash2Icon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { displayTitle } from '@libs/photos-library-client';
import type { AlbumPage } from '@libs/photos-library-web';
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
  describeAlbumDeleteError,
  describeAlbumDeletion,
  useAlbumMembers,
  useDeleteAlbum,
  useMemoriesService,
} from '@projects/memories-client';
import type { Album } from '@projects/memories-contracts';

import { ALBUMS_PATH } from './paths';

/** Deletes an album, and none of what's in it, once it's confirmed. Only its owner has it. */
export function DeleteAlbumButton({
  album,
  setLeaving,
}: { album: Album } & AlbumPage) {
  const { userId } = useMemoriesService();
  const router = useRouter();
  const { data: members } = useAlbumMembers(album.id);
  const remove = useDeleteAlbum(album.id);
  const [open, setOpen] = useState(false);
  const isOwner = members?.some(
    (member) => member.userId === userId && member.role === 'owner',
  );
  if (!members || !isOwner) return null;

  const confirm = async () => {
    setLeaving(true);
    try {
      await remove.mutateAsync();
    } catch {
      setLeaving(false);
      // The dialog stays open, saying why.
      return;
    }
    // Not in the mutation's callbacks: a live event can take this button off the page first, and then
    // they don't run. Replaced, so Back doesn't come to an album that's gone.
    router.replace(ALBUMS_PATH);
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
        <Button variant="outline" size="lg" aria-label="Delete album">
          <Trash2Icon />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            Delete {displayTitle(album.title)}?
          </AlertDialogTitle>
          <AlertDialogDescription>
            {describeAlbumDeletion(album, members)}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {remove.error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {describeAlbumDeleteError(remove.error)}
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
            {remove.isPending ? 'Deleting…' : 'Delete album'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
