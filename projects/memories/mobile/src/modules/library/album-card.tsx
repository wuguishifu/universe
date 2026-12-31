import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { StyleSheet } from 'react-native';

import {
  displayTitle,
  formatDateRange,
  formatDay,
} from '@libs/photos-library-client';
import type { Album } from '@libs/photos-library-contracts';

import { useColors } from '../theme';

import { CoverCard } from './cover-card';

/** An album in the list: its cover, title and dates. */
export function AlbumCard({ album, width }: { album: Album; width: number }) {
  const colors = useColors();
  return (
    <CoverCard
      href={{ pathname: '/albums/[slug]', params: { slug: album.slug } }}
      width={width}
      cover={
        album.cover ? (
          <Image
            source={album.cover.url}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            transition={150}
            recyclingKey={album.id}
          />
        ) : (
          <SymbolView
            name="photo.on.rectangle"
            size={36}
            tintColor={colors.muted}
          />
        )
      }
      title={displayTitle(album.title)}
      lines={[
        formatDateRange(album.startAt, album.endAt) ??
          formatDay(album.happenedAt ?? album.addedAt),
      ]}
    />
  );
}
