import { Stack } from 'expo-router';
import {
  FlatList,
  RefreshControl,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';

import { useAlbums } from '@libs/photos-library-client';

import { AccountButton } from '../../modules/library/account-button';
import { AlbumCard } from '../../modules/library/album-card';
import { usePullToRefresh } from '../../modules/library/use-pull-to-refresh';
import { Button, Loading, Message } from '../../modules/ui/ui';

const COLUMNS = 2;
const PADDING = 16;
const GAP = 16;

/** The albums someone made or was added to, newest first. */
export default function AlbumsScreen() {
  const albums = useAlbums();
  const { width } = useWindowDimensions();
  const pull = usePullToRefresh(albums.refetch);
  const cardWidth = (width - PADDING * 2 - GAP * (COLUMNS - 1)) / COLUMNS;

  return (
    <>
      <Stack.Screen options={{ headerRight: () => <AccountButton /> }} />
      {albums.isPending ? (
        <Loading />
      ) : albums.data === undefined ? (
        // A failed refetch keeps the albums it had: this is for a first load that failed.
        <Message
          title="Couldn't load your albums"
          body="Check your connection and try again."
          action={
            <Button title="Try again" onPress={() => void albums.refetch()} />
          }
        />
      ) : (
        <FlatList
          data={albums.data}
          keyExtractor={(album) => album.id}
          numColumns={COLUMNS}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.content}
          columnWrapperStyle={styles.row}
          refreshControl={<RefreshControl {...pull} />}
          renderItem={({ item }) => (
            <AlbumCard album={item} width={cardWidth} />
          )}
          ListEmptyComponent={
            <Message
              title="No albums yet"
              body="Albums you make, or that someone shares with you, show up here."
            />
          }
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  content: { padding: PADDING, gap: 24, flexGrow: 1 },
  row: { gap: GAP },
});
