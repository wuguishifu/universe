import { Link } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { Pressable } from 'react-native';

import { useColors } from '../theme';

/** Opens who the album is shared with (`/albums/[slug]/members`). */
export function ShareButton({ slug }: { slug: string }) {
  const colors = useColors();
  return (
    <Link
      href={{ pathname: '/albums/[slug]/members', params: { slug } }}
      asChild
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Shared with"
        hitSlop={8}
      >
        <SymbolView name="person.2" size={22} tintColor={colors.text} />
      </Pressable>
    </Link>
  );
}
