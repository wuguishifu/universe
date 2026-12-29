'use client';

import { FolderPlusIcon } from 'lucide-react';

import {
  describeAddError,
  describeAddition,
  describeNotAdded,
  useAddItems,
} from '@projects/memories-client';
import type { Album, AlbumItemSummary } from '@projects/memories-contracts';

import { PickAlbumButton } from './pick-album-button';
import { useChangedCount } from './use-changed-count';

/** Adds the selected items to an album. They stay in any others. */
export function AddItemsButton({
  album,
  items,
  onAdded,
}: {
  /** The one they're shown in, or null in the library. */
  album: Pick<Album, 'id'> | null;
  items: AlbumItemSummary[];
  /** Gets how many were added. */
  onAdded: (count: number) => void;
}) {
  const changed = useChangedCount(onAdded);
  return (
    <PickAlbumButton
      Icon={FolderPlusIcon}
      label="Add to album"
      except={album?.id}
      plan={describeAddition(items)}
      action={useAddItems(changed.add)}
      describeLeft={describeNotAdded}
      describeError={describeAddError}
      changed={changed}
    />
  );
}
