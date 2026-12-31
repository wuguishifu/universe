import { useRouter } from 'expo-router';

import type { ItemSelection } from '@libs/photos-library-client';
import { describeAddition } from '@projects/memories-client';

import { BarButtonSheet } from '../../../modules/bar-button-sheet';

import { setAlbumRequest } from './album-request';

/**
 * Adds the selected items to an album picked in a sheet (`library/add`), then stops selecting. When none can be added, it says so out of the bar button it's given the label of instead.
 */
export function useAddSelected(
  selection: ItemSelection,
  /** The grid they're in (`viewed-list`): the library's, or its favorites'. */
  listName: string,
) {
  const router = useRouter();
  return async (from: string) => {
    const addition = describeAddition(selection.items);
    if (addition.itemIds.length === 0) {
      await BarButtonSheet.show({
        from,
        title: addition.title,
        message: addition.body,
        action: 'OK',
        destructive: false,
      });
      return;
    }
    setAlbumRequest({
      ...addition,
      listName,
      onDone: selection.end,
    });
    router.push({ pathname: '/library/add', params: { list: listName } });
  };
}
