'use client';

import { PencilIcon, PlusIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { displayTitle } from '@libs/photos-library-client';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@libs/web-ui';
import {
  describeCollectionError,
  useCreateCollection,
  useRenameCollection,
} from '@projects/memories-client';
import type { Album, Collection } from '@projects/memories-contracts';

import { CollectionNameForm } from './collection-name-form';
import { collectionHref } from './paths';

/** Makes an empty collection in an album, then goes to it to upload. */
export function NewCollectionButton({ album }: { album: Album }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const create = useCreateCollection(album.id);
  // Made, so it's going to its page: the dialog goes when that opens.
  const busy = create.isPending || create.isSuccess;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        create.reset();
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost">
          <PlusIcon data-icon="inline-start" />
          New collection
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>New collection</DialogTitle>
          <DialogDescription>
            A named part of {displayTitle(album.title)}. It starts empty: upload
            to it next, or select photos in the album and group them into it.
          </DialogDescription>
        </DialogHeader>
        <CollectionNameForm
          label="Create"
          busyLabel="Creating…"
          busy={busy}
          error={create.error && describeCollectionError(create.error)}
          onSubmit={(title) =>
            create.mutate(title, {
              onSuccess: ({ id }) => router.push(collectionHref(id)),
            })
          }
        />
      </DialogContent>
    </Dialog>
  );
}

export function RenameCollectionButton({
  collection,
}: {
  collection: Collection;
}) {
  const [open, setOpen] = useState(false);
  const rename = useRenameCollection(collection);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (rename.isPending) return;
        rename.reset();
        setOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline" size="lg" aria-label="Rename collection">
          <PencilIcon />
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={!rename.isPending}>
        <DialogHeader>
          <DialogTitle>Rename collection</DialogTitle>
          <DialogDescription>
            Everyone in {displayTitle(collection.album.title)} sees its name.
          </DialogDescription>
        </DialogHeader>
        <CollectionNameForm
          initial={collection.title}
          label="Save"
          busyLabel="Saving…"
          busy={rename.isPending}
          error={rename.error && describeCollectionError(rename.error)}
          onSubmit={(title) =>
            rename.mutate(title, { onSuccess: () => setOpen(false) })
          }
        />
      </DialogContent>
    </Dialog>
  );
}
