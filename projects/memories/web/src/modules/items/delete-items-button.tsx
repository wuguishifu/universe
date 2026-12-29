'use client';

import { Trash2Icon } from 'lucide-react';
import { useState } from 'react';

import {
  describeDeleteError,
  describeDeletion,
  useDeleteItems,
} from '@projects/memories-client';
import type { Album, AlbumItemSummary } from '@projects/memories-contracts';

import { ConfirmItemsButton } from './confirm-items-button';
import { useChangedCount } from './use-changed-count';

/** Deletes the selected items for everyone, once it's confirmed. */
export function DeleteItemsButton({
  album,
  items,
  onRemoved,
}: {
  /** Null in the library. */
  album: Pick<Album, 'id'> | null;
  items: AlbumItemSummary[];
  onRemoved: (count: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const changed = useChangedCount(onRemoved);
  const deleteItems = useDeleteItems(album?.id ?? null, changed.add);
  return (
    <ConfirmItemsButton
      Icon={Trash2Icon}
      label="Delete"
      busyLabel="Deleting…"
      variant="destructive"
      open={open}
      setOpen={setOpen}
      plan={describeDeletion(items)}
      action={deleteItems}
      describeError={describeDeleteError}
      changed={changed}
    />
  );
}
