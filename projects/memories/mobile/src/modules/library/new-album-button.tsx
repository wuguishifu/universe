import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { ActivityIndicator, Pressable } from 'react-native';

import { useColors } from '../theme';

import { useNewAlbum } from './use-new-album';

/** Makes an album, and opens it to add photos. */
export function NewAlbumButton() {
  const colors = useColors();
  const router = useRouter();
  const { making, askForTitle } = useNewAlbum(({ slug }) =>
    router.push({ pathname: '/albums/[slug]', params: { slug } }),
  );

  if (making) return <ActivityIndicator />;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="New album"
      hitSlop={8}
      onPress={askForTitle}
    >
      <SymbolView name="plus" size={22} tintColor={colors.text} />
    </Pressable>
  );
}
