import { useRef } from 'react';
import { Alert } from 'react-native';

import { formatCount, type ItemSelection } from '@libs/photos-library-client';
import {
  describeDeleteError,
  describeDeletion,
  useDeleteItems,
} from '@projects/memories-client';

import { BarButtonSheet } from '../../../modules/bar-button-sheet';

/**
 * Deletes the album's selected items, or with null, the library's, then stops selecting. `confirmDelete` asks first, in a sheet out of the
 * bar button it's given the label of.
 */
export function useDeleteSelected(
  albumId: string | null,
  selection: ItemSelection,
) {
  // How many are gone, for when a big delete fails partway.
  const deletedCount = useRef(0);
  const deleteItems = useDeleteItems(albumId, (deleted) => {
    deletedCount.current += deleted;
  });

  const remove = async (itemIds: string[]) => {
    deletedCount.current = 0;
    try {
      await deleteItems.mutateAsync(itemIds);
      selection.end();
    } catch (error) {
      if (deletedCount.current === 0) {
        Alert.alert("Couldn't delete them", describeDeleteError(error));
        return;
      }
      // Those aren't there to select anymore.
      selection.end();
      Alert.alert(
        `Deleted ${formatCount(deletedCount.current, 'item')}`,
        `The others weren't deleted. ${describeDeleteError(error)}`,
      );
    }
  };

  const confirmDelete = async (from: string) => {
    const { itemIds, title, body } = describeDeletion(selection.items);
    if (itemIds.length === 0) {
      await BarButtonSheet.show({
        from,
        title,
        message: body,
        action: 'OK',
        destructive: false,
      });
      return;
    }
    const confirmed = await BarButtonSheet.show({
      from,
      title,
      message: body,
      action: 'Delete',
      destructive: true,
    });
    if (confirmed) await remove(itemIds);
  };

  return { deleting: deleteItems.isPending, confirmDelete };
}
