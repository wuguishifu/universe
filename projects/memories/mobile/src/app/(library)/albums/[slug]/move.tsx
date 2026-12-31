import { useLocalSearchParams } from 'expo-router';
import { useRef } from 'react';

import { formatCount, useAlbum } from '@libs/photos-library-client';
import {
  describeMoveError,
  describeStayed,
  useMoveItems,
} from '@projects/memories-client';

import { AlbumPickerSheet } from '../../../../modules/library/album-picker-sheet';
import { albumList } from '../../../../modules/library/timeline/viewed-list';

/** Where to move what's selected in an album: every other album the viewer can see. */
export default function MoveScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  // Loaded already, by the album under the sheet: without it, nothing was selected.
  const album = useAlbum(slug);
  const moved = useRef(0);
  const move = useMoveItems(album.data?.id ?? '', (count) => {
    moved.current += count;
  });
  return (
    <AlbumPickerSheet
      listName={albumList(slug)}
      except={slug}
      action={move}
      doneCount={moved}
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
