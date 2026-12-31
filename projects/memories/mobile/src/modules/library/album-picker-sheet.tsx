import type { UseMutationResult } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { Stack, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react';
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
  useAlbums,
} from '@libs/photos-library-client';
import type { Album } from '@libs/photos-library-contracts';

import { useColors } from '../theme';
import { Button, Message } from '../ui/ui';

import { describeLoadError } from './album-errors';
import { clearAlbumRequest, getAlbumRequest } from './album-request';
import { useNewAlbum } from './use-new-album';

/** What putting the items in an album is called, in the sheet's messages. */
type Words = {
  /** When it was opened without any (a link). */
  nothing: { title: string; body: string };
  /** When none of them went in. */
  failed: string;
  /** When only some did. */
  some: (count: number) => { title: string; body: string };
};

/** What an action has done so far, for when a big one fails partway. */
type Done = {
  /** How many went in the album: some may have been there already. */
  count: number;
  /** Those that don't need trying again. */
  itemIds: string[];
};

/** Keeps what's done for the sheet, from the action's batches. */
export function useDone() {
  const done = useRef<Done>({ count: 0, itemIds: [] });
  const onBatch = (count: number, itemIds: string[]) => {
    done.current = {
      count: done.current.count + count,
      itemIds: [...done.current.itemIds, ...itemIds],
    };
  };
  return { done, onBatch };
}

/**
 * Which album to put the selected items in (`album-request`), as a sheet over their grid. Picking one,
 * or making one, puts them in it and closes the sheet.
 */
export function AlbumPickerSheet<TResult>({
  listName,
  except,
  action,
  done,
  describeLeft,
  describeError,
  words,
}: {
  /** The grid they're selected in. */
  listName: string;
  /** The slug of an album that can't be picked: the one they're in. */
  except?: string;
  action: UseMutationResult<
    TResult,
    Error,
    { itemIds: string[]; toAlbumId: string }
  >;
  /** What `action` has done so far (`useDone`). */
  done: RefObject<Done>;
  /** What to say about items the album had already, if it had any. */
  describeLeft: (
    result: TResult,
    to: Album,
  ) => { title: string; body: string } | null;
  describeError: (error: unknown) => string;
  words: Words;
}) {
  const colors = useColors();
  const router = useRouter();
  const [request] = useState(() => getAlbumRequest(listName));
  // After one fails partway, only the others: they may be put in another album.
  const itemIds = useRef(request?.itemIds ?? []);
  useEffect(clearAlbumRequest, []);
  const albums = useAlbums();

  const pick = async (to: Album) => {
    if (!request) return;
    done.current = { count: 0, itemIds: [] };
    try {
      const result = await action.mutateAsync({
        itemIds: itemIds.current,
        toAlbumId: to.id,
      });
      request.onDone();
      router.back();
      const left = describeLeft(result, to);
      if (left) Alert.alert(left.title, left.body);
    } catch (error) {
      const { count } = done.current;
      if (count === 0) {
        Alert.alert(words.failed, describeError(error));
        return;
      }
      const finished = new Set(done.current.itemIds);
      itemIds.current = itemIds.current.filter((id) => !finished.has(id));
      // The sheet stays, to try the others again.
      request.onDone();
      const some = words.some(count);
      Alert.alert(some.title, `${some.body} ${describeError(error)}`);
    }
  };
  // It's in the list once it's made: if the rest fails, it can be picked there.
  const newAlbum = useNewAlbum((album) => void pick(album));
  const pickedId = action.isPending ? action.variables.toAlbumId : undefined;
  const busy = action.isPending || newAlbum.making;

  if (!request) {
    return (
      <Message
        {...words.nothing}
        action={<Button title="Close" onPress={() => router.back()} />}
      />
    );
  }
  if (!albums.data) {
    if (!albums.error) return <ActivityIndicator style={styles.loading} />;
    return (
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
    <ScrollView contentContainerStyle={styles.content}>
      {/* Closing it wouldn't stop what's started. */}
      <Stack.Screen options={{ gestureEnabled: !busy }} />
      <Text style={[styles.title, { color: colors.text }]}>
        {request.title}
      </Text>
      <Text style={[styles.description, { color: colors.muted }]}>
        {request.body}
      </Text>
      <View style={styles.list}>
        <AlbumRow
          title="New Album"
          cover={<SymbolView name="plus" size={22} tintColor={colors.text} />}
          working={newAlbum.making}
          disabled={busy}
          onPress={newAlbum.askForTitle}
        />
        {albums.data
          .filter((album) => album.slug !== except)
          .map((album) => (
            <AlbumRow
              key={album.id}
              title={displayTitle(album.title)}
              detail={formatCount(album.itemCount, 'item')}
              cover={
                album.cover ? (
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
                )
              }
              working={pickedId === album.id}
              disabled={busy}
              onPress={() => void pick(album)}
            />
          ))}
      </View>
    </ScrollView>
  );
}

function AlbumRow({
  title,
  detail,
  cover,
  working,
  disabled,
  onPress,
}: {
  title: string;
  detail?: string;
  cover: ReactNode;
  /** Whether it's the one picked, and the items are on their way. */
  working: boolean;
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
        { opacity: pressed || (disabled && !working) ? 0.5 : 1 },
      ]}
    >
      <View style={[styles.cover, { backgroundColor: colors.surface }]}>
        {cover}
      </View>
      <View style={styles.rowText}>
        <Text numberOfLines={1} style={[styles.name, { color: colors.text }]}>
          {title}
        </Text>
        {detail && (
          <Text style={[styles.count, { color: colors.muted }]}>{detail}</Text>
        )}
      </View>
      {working && <ActivityIndicator />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  loading: { flex: 1 },
  content: { padding: 20, paddingBottom: 40 },
  title: { fontSize: 20, fontWeight: '700' },
  description: { fontSize: 14, lineHeight: 20, marginTop: 6 },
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
