import { useLocalSearchParams } from 'expo-router';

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

/** Which album to add what's selected in the library, or its favorites (`list`), to. */
export default function AddToAlbumScreen() {
  const { list = LIBRARY_LIST } = useLocalSearchParams<{ list?: string }>();
  const { done, onBatch } = useDone();
  const add = useAddItems(onBatch);
  return (
    <AlbumPickerSheet
      listName={list}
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
