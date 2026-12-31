import * as Burnt from 'burnt';
import * as Haptics from 'expo-haptics';
import { SymbolView } from 'expo-symbols';
import { Alert, Pressable, type StyleProp, type ViewStyle } from 'react-native';

import type { AlbumItemSummary } from '@libs/photos-library-contracts';
import {
  describeFavoriteError,
  useFavorites,
  useSetFavorites,
} from '@projects/memories-client';

/** The heart of an item that's open: whether it's a favorite, and a tap to change that. */
export function FavoriteButton({
  item,
  leavesList,
  style,
}: {
  item: AlbumItemSummary;
  /** Whether it's gone from what's being viewed once it isn't one, so it says where it went. */
  leavesList: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const favorites = useFavorites();
  const setFavorites = useSetFavorites();
  const isFavorite = favorites?.has(item.id) ?? false;

  const toggle = async () => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    try {
      await setFavorites.mutateAsync({
        itemIds: [item.id],
        favorite: !isFavorite,
      });
    } catch (error) {
      Alert.alert("Couldn't save that", describeFavoriteError(error));
      return;
    }
    if (isFavorite && leavesList) {
      // Not for long: it covers the heart, which puts it back.
      Burnt.toast({
        title: 'Removed from Favorites',
        preset: 'done',
        duration: 1,
      });
    }
  };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Favorite"
      accessibilityState={{ selected: isFavorite }}
      disabled={!favorites}
      onPress={() => void toggle()}
      style={style}
    >
      <SymbolView
        name={isFavorite ? 'heart.fill' : 'heart'}
        size={22}
        tintColor="#ffffff"
      />
    </Pressable>
  );
}
