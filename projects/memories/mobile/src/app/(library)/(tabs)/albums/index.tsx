import { Stack } from 'expo-router';
import {
  View,
  FlatList,
  RefreshControl,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
} from 'react-native';

import { useAlbums } from '@libs/photos-library-client';

import { AccountButton } from '../../../../modules/library/account-button';
import {
  AlbumCard,
  AlbumCardSkeleton,
} from '../../../../modules/library/album-card';
import { Pulse } from '../../../../modules/library/grid-skeleton';
import { NewAlbumButton } from '../../../../modules/library/new-album-button';
import { usePullToRefresh } from '../../../../modules/library/use-pull-to-refresh';
import { Button, Message } from '../../../../modules/ui/ui';
import { useUploadTrayInset } from '../../../../modules/upload/upload-tray';

const COLUMNS = 2;
const PADDING = 16;
const GAP = 16;
const ROW_GAP = 24;

/** The albums someone made or was added to, newest first. */
export default function AlbumsScreen() {
  const albums = useAlbums();
  const { width, height } = useWindowDimensions();
  const pull = usePullToRefresh(albums.refetch);
  const trayInset = useUploadTrayInset();
  const cardWidth = (width - PADDING * 2 - GAP * (COLUMNS - 1)) / COLUMNS;
  // Enough to fill the screen: a card is its square cover and two lines under it.
  const skeletonRows = Math.ceil(height / (cardWidth + 60 + ROW_GAP));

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
      {albums.isPending ? (
        // Laid out as the list will be, so nothing moves when it arrives.
        <ScrollView
          scrollEnabled={false}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.content}
        >
          <Pulse>
            <View style={styles.skeletonRows}>
              {Array.from({ length: skeletonRows }, (_, row) => (
                <View key={row} style={[styles.row, styles.skeletonRow]}>
                  {Array.from({ length: COLUMNS }, (_, column) => (
                    <AlbumCardSkeleton key={column} width={cardWidth} />
                  ))}
                </View>
              ))}
            </View>
          </Pulse>
        </ScrollView>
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
          contentContainerStyle={[
            styles.content,
            { paddingBottom: PADDING + trayInset },
          ]}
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
  content: { padding: PADDING, gap: ROW_GAP, flexGrow: 1 },
  row: { gap: GAP },
  skeletonRows: { gap: ROW_GAP },
  skeletonRow: { flexDirection: 'row' },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 20,
    paddingHorizontal: 8,
  },
});
