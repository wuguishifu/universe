import { useRef } from 'react';

import { formatCount } from '@libs/photos-library-client';
import {
  describeAddError,
  describeNotAdded,
  useAddItems,
} from '@projects/memories-client';

import { AlbumPickerSheet } from '../../../modules/library/album-picker-sheet';
import { LIBRARY_LIST } from '../../../modules/library/timeline/viewed-list';

/** Which album to add what's selected in the library to. */
export default function AddToAlbumScreen() {
  const added = useRef(0);
  const add = useAddItems((count) => {
    added.current += count;
  });
  return (
    <AlbumPickerSheet
      listName={LIBRARY_LIST}
      action={add}
      doneCount={added}
      describeLeft={describeNotAdded}
      describeError={describeAddError}
      words={{
        nothing: {
          title: 'Nothing to add',
          body: 'Select photos in your library first.',
        },
        failed: "Couldn't add them",
        some: (count) => ({
          title: `Added ${formatCount(count, 'item')}`,
          body: "The others weren't added.",
        }),
      }}
    />
  );
}
