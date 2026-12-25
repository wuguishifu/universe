import { Stack, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
} from 'react-native';

import {
  cutsOfPages,
  parseSearch,
  useLibraryInfinite,
} from '@projects/clipper-client';

import { ClipCard, ClipCardSkeleton } from '../../modules/library/clip-card';
import {
  hasFilters,
  NO_FILTERS,
  useLibraryView,
} from '../../modules/library/library-view';
import { Avatar } from '../../modules/profile/avatar';
import { useColors } from '../../modules/theme';
import { Button, Message } from '../../modules/ui/ui';
import { usePullToRefresh } from '../../modules/ui/use-pull-to-refresh';

/** How long typing has to pause before the library searches. */
const SEARCH_DELAY_MS = 250;
const SKELETONS = 4;
/** Thumbnail URLs last for hours: one that fails sooner than this after loading hasn't expired. */
const FRESH_MS = 60_000;

/** The signed-in user's clips: all of them, or what the search and the filters sheet narrow it to. */
export default function LibraryScreen() {
  const { view, change } = useLibraryView();
  const library = useLibraryInfinite(view);
  const { refetch, dataUpdatedAt } = library;
  const pull = usePullToRefresh(refetch);
  const pages = library.data?.pages;
  const cuts = useMemo(() => cutsOfPages(pages ?? []), [pages]);
  // Every thumbnail of a page expires at once: one refetch is enough for all of them. A picture
  // that's missing fails however new its URL is, so refetching for it would never end.
  const onExpired = useCallback(() => {
    if (Date.now() - dataUpdatedAt < FRESH_MS) return;
    void refetch({ cancelRefetch: false });
  }, [refetch, dataUpdatedAt]);

  // Not `hasFilters`: an order is one, but leaves nothing out.
  const narrowed =
    view.q !== undefined ||
    view.game !== undefined ||
    view.category !== undefined;

  return (
    <>
      <LibraryHeader />
      {library.isPending ? (
        <ScrollView
          scrollEnabled={false}
          contentInsetAdjustmentBehavior="automatic"
          contentContainerStyle={styles.content}
        >
          {Array.from({ length: SKELETONS }, (_, i) => (
            <ClipCardSkeleton key={i} />
          ))}
        </ScrollView>
      ) : library.data === undefined ? (
        // A failed refetch keeps the clips it had: this is for a first load that failed.
        <Message
          title="Couldn't load your clips"
          body={library.error?.message}
          action={<Button title="Try again" onPress={() => void refetch()} />}
        />
      ) : (
        <FlatList
          // Another view is another list, so it starts from its top. (Scrolling to 0 would put the
          // first clip under the header, which the system insets the list by.)
          key={JSON.stringify(view)}
          data={cuts}
          keyExtractor={(cut) => cut.cutId}
          renderItem={({ item }) => (
            <ClipCard cut={item} onExpired={onExpired} />
          )}
          contentInsetAdjustmentBehavior="automatic"
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.content}
          style={library.isPlaceholderData && styles.stale}
          refreshControl={<RefreshControl {...pull} />}
          onEndReachedThreshold={1}
          onEndReached={() => {
            // After a page fails, the footer asks for it: the list trying again by itself would
            // keep swapping the footer's error for its spinner.
            if (
              library.hasNextPage &&
              !library.isFetching &&
              !library.isFetchNextPageError
            ) {
              void library.fetchNextPage();
            }
          }}
          ListFooterComponent={
            library.isFetchingNextPage ? (
              <ActivityIndicator />
            ) : library.isFetchNextPageError ? (
              <Message
                title="Couldn't load more clips"
                body={library.error?.message}
                action={
                  <Button
                    variant="plain"
                    title="Try again"
                    onPress={() => void library.fetchNextPage()}
                  />
                }
              />
            ) : undefined
          }
          ListEmptyComponent={
            narrowed ? (
              <Message
                title="No clips match"
                body="Try another search, or change the filters."
                action={
                  hasFilters(view) && (
                    <Button
                      variant="plain"
                      title="Clear filters"
                      onPress={() => change(NO_FILTERS)}
                    />
                  )
                }
              />
            ) : (
              <Message
                title="No clips yet"
                body="Clips cut from your recordings show up here."
              />
            )
          }
        />
      )}
    </>
  );
}

/** The profile button, the search bar, and the filters button, which is filled in while any is set. */
function LibraryHeader() {
  const router = useRouter();
  const colors = useColors();
  const { view, change } = useLibraryView();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const search = (text: string, delayMs: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => change({ q: parseSearch(text) }), delayMs);
  };
  const filtered = hasFilters(view);

  return (
    <Stack.Screen
      options={{
        headerLeft: () => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Profile"
            hitSlop={8}
            onPress={() => router.push('/profile')}
          >
            <Avatar size={32} />
          </Pressable>
        ),
        headerRight: () => (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={filtered ? 'Filters, on' : 'Filters'}
            hitSlop={8}
            onPress={() => router.push('/filters')}
            style={styles.headerButton}
          >
            <SymbolView
              name={
                filtered
                  ? 'line.3.horizontal.decrease.circle.fill'
                  : 'line.3.horizontal.decrease.circle'
              }
              size={26}
              tintColor={colors.text}
            />
          </Pressable>
        ),
        headerSearchBarOptions: {
          placeholder: 'Search clips',
          placement: 'stacked',
          hideWhenScrolling: false,
          autoCapitalize: 'none',
          onChangeText: (event) =>
            search(event.nativeEvent.text, SEARCH_DELAY_MS),
          onSearchButtonPress: (event) => search(event.nativeEvent.text, 0),
          onCancelButtonPress: () => search('', 0),
        },
      }}
    />
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 24, flexGrow: 1 },
  stale: { opacity: 0.6 },
  headerButton: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
