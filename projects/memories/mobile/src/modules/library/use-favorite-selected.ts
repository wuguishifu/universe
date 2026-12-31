import { Alert } from 'react-native';

import type { ItemSelection } from '@libs/photos-library-client';
import {
  describeFavoriteError,
  describeFavoriting,
  useFavorites,
  useSetFavorites,
} from '@projects/memories-client';

import { BarButtonSheet } from '../../../modules/bar-button-sheet';

export type FavoriteSelected = {
  /** What the button does: makes what's selected favorites, or if they all are, not. */
  label: 'Favorite' | 'Unfavorite';
  /** False until it's known which are favorites. */
  ready: boolean;
  saving: boolean;
  /** Does it, given the label of the bar button it's asked from. */
  run: (from: string) => Promise<void>;
};

/**
 * Makes the selected items favorites, or not, then stops selecting. When some have to be left out, it
 * says so first, in a sheet out of the button.
 */
export function useFavoriteSelected(
  selection: ItemSelection,
): FavoriteSelected {
  const favorites = useFavorites();
  const setFavorites = useSetFavorites();
  const plan = favorites && describeFavoriting(selection.items, favorites);
  const label = plan?.favorite === false ? 'Unfavorite' : 'Favorite';

  const run = async (from: string) => {
    if (!plan) return;
    const { itemIds, favorite, asks, title, body } = plan;
    if (asks) {
      const none = itemIds.length === 0;
      const confirmed = await BarButtonSheet.show({
        from,
        title,
        message: body,
        action: none ? 'OK' : label,
        destructive: false,
      });
      if (none || !confirmed) return;
    }
    try {
      await setFavorites.mutateAsync({ itemIds, favorite });
    } catch (error) {
      Alert.alert("Couldn't save your favorites", describeFavoriteError(error));
      return;
    }
    selection.end();
  };

  return { label, ready: !!plan, saving: setFavorites.isPending, run };
}
