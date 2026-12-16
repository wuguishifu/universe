import { Alert } from 'react-native';

import type { ItemSelection } from '@libs/photos-library-client';
import {
  describeDeleteError,
  describeDeletion,
  useDeleteItems,
} from '@projects/memories-client';

import { BarButtonSheet } from '../../../modules/bar-button-sheet';

/**
 * Deletes the selected items, then stops selecting. `confirmDelete` asks first, in a sheet out of the
 * bar button it's given the label of.
 */
export function useDeleteSelected(albumId: string, selection: ItemSelection) {
  const deleteItems = useDeleteItems(albumId);

  const remove = async (itemIds: string[]) => {
    try {
      await deleteItems.mutateAsync(itemIds);
      selection.end();
    } catch (error) {
      Alert.alert("Couldn't delete them", describeDeleteError(error));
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
