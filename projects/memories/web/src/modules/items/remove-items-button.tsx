'use client';

import { FolderMinusIcon } from 'lucide-react';
import { useState } from 'react';

import type { SelectedItems } from '@libs/photos-library-web';
import {
  describeRemoval,
  describeRemoveError,
  useAlbumMembers,
  useMemoriesService,
  useRemoveItems,
} from '@projects/memories-client';

import { ConfirmItemsButton } from './confirm-items-button';
import { useChangedCount } from './use-changed-count';

/** Takes the selected items out of the album, once it's confirmed. They aren't deleted. */
export function RemoveItemsButton({ album, items, onRemoved }: SelectedItems) {
  const { userId } = useMemoriesService();
  const [open, setOpen] = useState(false);
  const changed = useChangedCount(onRemoved);
  const removeItems = useRemoveItems(album.id, changed.add);
  // The album's owner can take out anyone's.
  const members = useAlbumMembers(album.id, { enabled: open });
  const isOwner = members.data?.some(
    (member) => member.userId === userId && member.role === 'owner',
  );
  return (
    <ConfirmItemsButton
      Icon={FolderMinusIcon}
      label="Remove"
      busyLabel="Removing…"
      variant="outline"
      open={open}
      setOpen={setOpen}
      plan={
        isOwner === undefined && !members.error
          ? undefined
          : describeRemoval(items, { isOwner: isOwner ?? false })
      }
      action={removeItems}
      describeError={describeRemoveError}
      changed={changed}
    />
  );
}
