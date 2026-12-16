import { Image } from 'expo-image';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {
  displayTitle,
  formatCount,
  useAlbum,
  useAlbums,
} from '@libs/photos-library-client';
import type { Album } from '@libs/photos-library-contracts';
import {
  describeMoveError,
  describeStayed,
  useMoveItems,
} from '@projects/memories-client';

import { describeLoadError } from '../../../../modules/library/album-errors';
import {
  clearMoveRequest,
  getMoveRequest,
} from '../../../../modules/library/use-move-selected';
import { useColors } from '../../../../modules/theme';
import { Button, Message } from '../../../../modules/ui/ui';

/**
 * Where to move what's selected in an album, as a sheet over it: every other album the viewer can
 * see. Picking one moves them and closes the sheet.
 */
export default function MoveScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const colors = useColors();
  const router = useRouter();
  const [request] = useState(() => getMoveRequest(slug));
  useEffect(clearMoveRequest, []);
  const album = useAlbum(slug);
  const albums = useAlbums();
  // How many have moved, for when a big move fails partway.
  const movedCount = useRef(0);
  const move = useMoveItems(album.data?.id ?? '', (moved) => {
    movedCount.current += moved;
  });
  const movingTo = move.isPending ? move.variables.toAlbumId : undefined;

  if (!request || album.data === null) {
    return (
      <Message
        title="Nothing to move"
        body="Select photos in an album first."
        action={<Button title="Close" onPress={() => router.back()} />}
      />
    );
  }
  const error = album.error ?? albums.error;
  if (error && (!album.data || !albums.data)) {
    return (
      <Message
        title="Couldn't load your albums"
        body={describeLoadError(error)}
        action={
          <Button
            title="Try again"
            onPress={() => {
              void album.refetch();
              void albums.refetch();
            }}
          />
        }
      />
    );
  }
  if (!album.data || !albums.data) {
    return <ActivityIndicator style={styles.loading} />;
  }

  const moveTo = async (to: Album) => {
    movedCount.current = 0;
    try {
      const moved = await move.mutateAsync({
        itemIds: request.itemIds,
        toAlbumId: to.id,
      });
      request.onMoved();
      router.back();
      const stayed = describeStayed(moved, to);
      if (stayed) Alert.alert(stayed.title, stayed.body);
    } catch (e) {
      if (movedCount.current === 0) {
        Alert.alert("Couldn't move them", describeMoveError(e));
        return;
      }
      // Those aren't in the album to select anymore. The sheet stays, to try the others again.
      request.onMoved();
      Alert.alert(
        `Moved ${formatCount(movedCount.current, 'item')}`,
        `The others didn't move. ${describeMoveError(e)}`,
      );
    }
  };
  const others = albums.data.filter((other) => other.slug !== slug);

  return (
    <ScrollView contentContainerStyle={styles.content}>
      {/* Closing it wouldn't stop a move that's started. */}
      <Stack.Screen options={{ gestureEnabled: !move.isPending }} />
      <Text style={[styles.title, { color: colors.text }]}>
        {request.title}
      </Text>
      <Text style={[styles.description, { color: colors.muted }]}>
        {request.body}
      </Text>
      {others.length === 0 && (
        <Text style={[styles.empty, { color: colors.muted }]}>
          There&apos;s no other album to move to yet.
        </Text>
      )}
      <View style={styles.list}>
        {others.map((other) => (
          <AlbumRow
            key={other.id}
            album={other}
            moving={movingTo === other.id}
            disabled={movingTo !== undefined}
            onPress={() => void moveTo(other)}
          />
        ))}
      </View>
    </ScrollView>
  );
}

function AlbumRow({
  album,
  moving,
  disabled,
  onPress,
}: {
  album: Album;
  moving: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.row,
        { opacity: pressed || (disabled && !moving) ? 0.5 : 1 },
      ]}
    >
      <View style={[styles.cover, { backgroundColor: colors.surface }]}>
        {album.cover ? (
          <Image
            source={album.cover.url}
            style={StyleSheet.absoluteFill}
            contentFit="cover"
            recyclingKey={album.id}
          />
        ) : (
          <SymbolView
            name="photo.on.rectangle"
            size={22}
            tintColor={colors.muted}
          />
        )}
      </View>
      <View style={styles.rowText}>
        <Text numberOfLines={1} style={[styles.name, { color: colors.text }]}>
          {displayTitle(album.title)}
        </Text>
        <Text style={[styles.count, { color: colors.muted }]}>
          {formatCount(album.itemCount, 'item')}
        </Text>
      </View>
      {moving && <ActivityIndicator />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1 },
  content: { padding: 20, paddingBottom: 40 },
  title: { fontSize: 20, fontWeight: '700' },
  description: { fontSize: 14, lineHeight: 20, marginTop: 6 },
  empty: { fontSize: 15, textAlign: 'center', marginTop: 40 },
  list: { marginTop: 12 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
  },
  cover: {
    width: 56,
    height: 56,
    borderRadius: 8,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowText: { flex: 1 },
  name: { fontSize: 17 },
  count: { fontSize: 14, marginTop: 2 },
});
