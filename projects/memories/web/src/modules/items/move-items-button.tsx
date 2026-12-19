'use client';

import { FolderInputIcon } from 'lucide-react';

import type { SelectedItems } from '@libs/photos-library-web';
import {
  describeMove,
  describeMoveError,
  describeStayed,
  useMoveItems,
} from '@projects/memories-client';

import { PickAlbumButton } from './pick-album-button';
import { useChangedCount } from './use-changed-count';

/** Moves the selected items to another album. */
export function MoveItemsButton({ album, items, onRemoved }: SelectedItems) {
  const changed = useChangedCount(onRemoved);
  return (
    <PickAlbumButton
      Icon={FolderInputIcon}
      label="Move"
      except={album.id}
      plan={describeMove(items)}
      action={useMoveItems(album.id, changed.add)}
      describeLeft={describeStayed}
      describeError={describeMoveError}
      changed={changed}
    />
  );
}
