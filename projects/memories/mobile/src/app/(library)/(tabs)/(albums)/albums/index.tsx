import { Stack } from 'expo-router';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';

import { useAlbums } from '@libs/photos-library-client';
import { useCollectionPages, useFavorites } from '@projects/memories-client';

import { AccountButton } from '../../../../../modules/library/account-button';
import { AlbumCard } from '../../../../../modules/library/album-card';
import { describeLoadError } from '../../../../../modules/library/album-errors';
import {
  CARD_COLUMNS,
  cardListStyles,
  CardSkeletons,
  useCardWidth,
} from '../../../../../modules/library/cover-card';
import { NewAlbumButton } from '../../../../../modules/library/new-album-button';
import { ShortcutRow } from '../../../../../modules/library/shortcut-row';
import { usePullToRefresh } from '../../../../../modules/library/use-pull-to-refresh';
import { Button, Message } from '../../../../../modules/ui/ui';
import { useUploadTrayInset } from '../../../../../modules/upload/upload-tray';

/**
 * The albums someone made or was added to, newest first, under what isn't an album: their favorites, and
 * the collections in all of them.
 */
export default function AlbumsScreen() {
  const albums = useAlbums();
  const collections = useCollectionPages();
  const favorites = useFavorites();
  const cardWidth = useCardWidth();
  const pull = usePullToRefresh(() =>
    Promise.all([albums.refetch(), collections.refetch()]),
  );
  const trayInset = useUploadTrayInset();

  let empty = (
    <Message
      title="No albums yet"
      body="Albums you make, or that someone shares with you, show up here."
    />
  );
  if (albums.isPending) {
    empty = <CardSkeletons lines={1} />;
  } else if (albums.data === undefined) {
    // A failed refetch keeps the albums it had: this is for a first load that failed.
    empty = (
      <Message
        title="Couldn't load your albums"
        body={describeLoadError(albums.error)}
        action={
          <Button title="Try again" onPress={() => void albums.refetch()} />
        }
      />
    );
  }

  return (
    <>
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={styles.actions}>
              <NewAlbumButton />
              <AccountButton />
            </View>
          ),
        }}
      />
      <FlatList
        data={albums.data}
        keyExtractor={(album) => album.id}
        numColumns={CARD_COLUMNS}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[
          cardListStyles.content,
          { paddingBottom: cardListStyles.content.padding + trayInset },
        ]}
        columnWrapperStyle={cardListStyles.row}
        refreshControl={<RefreshControl {...pull} />}
        renderItem={({ item }) => <AlbumCard album={item} width={cardWidth} />}
        ListHeaderComponent={
          <View>
            <ShortcutRow
              href="/favorites"
              icon="heart"
              title="Favorites"
              count={favorites?.size}
            />
            <ShortcutRow
              href="/collections"
              icon="square.stack"
              title="Collections"
              count={collections.data?.total}
            />
          </View>
        }
        ListEmptyComponent={empty}
      />
    </>
  );
}

const styles = StyleSheet.create({
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    paddingHorizontal: 8,
  },
});
