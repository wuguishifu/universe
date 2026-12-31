import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { formatCount } from '@libs/photos-library-client';
import {
  describeMoveError,
  describeStayed,
  useMoveItems,
} from '@projects/memories-client';

import {
  AlbumPickerSheet,
  useDone,
} from '../../../../modules/library/album-picker-sheet';
import { getAlbumRequest } from '../../../../modules/library/album-request';
import { albumList } from '../../../../modules/library/timeline/viewed-list';

/** Where to move what's selected in an album: every other album the viewer can see. */
export default function MoveScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  // Opened without a request, the sheet says there's nothing to move.
  const [from] = useState(
    () => getAlbumRequest(albumList(slug))?.fromAlbumId ?? '',
  );
  const { done, onBatch } = useDone();
  const move = useMoveItems(from, onBatch);
  return (
    <AlbumPickerSheet
      listName={albumList(slug)}
      except={slug}
      action={move}
      done={done}
      describeLeft={describeStayed}
      describeError={describeMoveError}
      words={{
        nothing: {
          title: 'Nothing to move',
          body: 'Select photos in an album first.',
        },
        failed: "Couldn't move them",
        some: (count) => ({
          title: `Moved ${formatCount(count, 'item')}`,
          body: "The others didn't move.",
        }),
      }}
    />
  );
}
