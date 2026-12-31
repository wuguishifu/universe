import { formatCount } from '@libs/photos-library-client';
import {
  describeAddError,
  describeNotAdded,
  useAddItems,
} from '@projects/memories-client';

import {
  AlbumPickerSheet,
  useDone,
} from '../../../modules/library/album-picker-sheet';
import { LIBRARY_LIST } from '../../../modules/library/timeline/viewed-list';

/** Which album to add what's selected in the library to. */
export default function AddToAlbumScreen() {
  const { done, onBatch } = useDone();
  const add = useAddItems(onBatch);
  return (
    <AlbumPickerSheet
      listName={LIBRARY_LIST}
      action={add}
      done={done}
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
