import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';

import {
  onlyItems,
  placeAt,
  positionOf,
  useTimelineItems,
} from '@libs/photos-library-client';
import type { AlbumItemSummary } from '@libs/photos-library-contracts';

import { Button, Message } from '../ui/ui';

import type { ViewedList } from './timeline/viewed-list';
import { ViewerPage } from './viewer-page';

/** How many items either side of the one showing are read, to be there once swiped to. */
const AHEAD = 4;
/**
 * How many pages the pager has either side of where it started. Every page of a list of thousands
 * would put the last ones too far along for a position on screen to be exact.
 */
const REACH = 500;
/** It starts again from where it is once it's this close to the last of them. */
const EDGE = 20;

/** What a viewer's page needs to know, whichever item it's of. */
type PageProps = {
  onTap: () => void;
  onZoomedChange: (zoomed: boolean) => void;
  /** Once something of the item it's opened on is on screen. */
  onShown: () => void;
};

/**
 * A grid's items side by side, in its order, from the one it's opened on. It reads those around the one
 * showing as it goes, so it can go through all of a list the grid has only loaded some of. Squares that
 * aren't items (an album's collections) have no page.
 */
export function ViewerPager({
  list,
  itemId,
  onCurrent,
  fallback,
  ...page
}: PageProps & {
  list: ViewedList;
  itemId: string;
  /** Gets the item a swipe ends on, and which of the grid's squares it is, or nothing while it loads. */
  onCurrent: (item: AlbumItemSummary | undefined, square?: number) => void;
  /** Instead, for an item that isn't in the grid. */
  fallback: ReactNode;
}) {
  const { width, height } = useWindowDimensions();
  const { source, timeZone, shown, latest } = list;
  const items = onlyItems(shown, latest);
  /** Which of the grid's items is showing, from 0, and its ID. */
  const [at, setAt] = useState<{ position: number; id: string | undefined }>(
    () => ({ position: positionOf(items, itemId) ?? -1, id: itemId }),
  );

  const around: Parameters<typeof useTimelineItems>[2]['squares'][number][] =
    [];
  for (let i = -AHEAD; i <= AHEAD; i++) {
    const found = at.position < 0 ? undefined : placeAt(items, at.position + i);
    if (!found) continue;
    const { month, place } = found;
    const squares = shown.find((was) => was.month === month.month);
    if (!squares) continue;
    const id = month.ids?.[place]?.id;
    const square = id === undefined ? undefined : positionOf([squares], id);
    // Until the grid has the month's squares, any that aren't items could be before it.
    const others =
      square === undefined
        ? (latest.find((now) => now.month === month.month)?.others?.length ?? 0)
        : 0;
    const start = square ?? place;
    around.push({
      month: month.month,
      start,
      end: start + others + 1,
      settled: true,
    });
  }
  const { contents, loaded, retry } = useTimelineItems(source, timeZone, {
    shown,
    latest,
    squares: around,
  });
  // The grid only knows which squares are in the months it has on screen.
  const known = shown.map((month) =>
    month.ids ? month : { ...month, ids: loaded.get(month.month) },
  );
  const knownItems = onlyItems(known, latest);
  const idAt = (position: number) => {
    const found = placeAt(knownItems, position);
    return found?.month.ids?.[found.place]?.id;
  };
  const itemAt = (position: number) => {
    const id = idAt(position);
    const square = id === undefined ? undefined : contents.get(id);
    return square?.type === 'item' ? square.item : undefined;
  };

  const total = knownItems.reduce((sum, { count }) => sum + count, 0);

  // Squares can come and go before it: it stays on the same item, or once that's gone, on what's there.
  const position =
    at.id === undefined ? undefined : positionOf(knownItems, at.id);
  const idHere = idAt(at.position);
  if (position !== undefined && position !== at.position) {
    setAt({ position, id: at.id });
  } else if (position === undefined && idHere !== undefined) {
    setAt({ position: at.position, id: idHere });
  } else if (total > 0 && at.position >= total) {
    // It was the last one.
    setAt({ position: total - 1, id: idAt(total - 1) });
  }

  const [middle, setMiddle] = useState(at.position);
  const first = Math.max(0, middle - REACH);
  const end = Math.min(total, middle + REACH + 1);
  // So many came or went before it that it's past the pages there are.
  const isOutside = at.position < first || at.position >= end;
  if (at.position >= 0 && at.position < total && isOutside) {
    setMiddle(at.position);
  }
  const positions = useMemo(
    () => Array.from({ length: Math.max(0, end - first) }, (_, i) => first + i),
    [first, end],
  );

  const ref = useRef<FlatList<number>>(null);
  const [initialIndex] = useState(at.position - first);
  /** The page it's scrolled to, and how wide they were. */
  const scrolledTo = useRef({ index: initialIndex, width });
  const index = at.position - first;
  // Before it's drawn, so it doesn't change under the user. A swipe is there already.
  useLayoutEffect(() => {
    const was = scrolledTo.current;
    if (was.index === index && was.width === width) return;
    scrolledTo.current = { index, width };
    if (index >= 0) ref.current?.scrollToIndex({ index, animated: false });
  }, [index, width]);

  const current = itemAt(at.position);
  const square = current && positionOf(known, current.id);
  useEffect(() => {
    onCurrent(current, square);
  }, [current, square, onCurrent]);

  if (at.position < 0 || total === 0) return fallback;
  return (
    <FlatList
      ref={ref}
      data={positions}
      keyExtractor={String}
      horizontal
      pagingEnabled
      showsHorizontalScrollIndicator={false}
      initialScrollIndex={initialIndex}
      getItemLayout={(_, i) => ({
        length: width,
        offset: width * i,
        index: i,
      })}
      // A page and its neighbours: each fetches its item's media.
      windowSize={3}
      initialNumToRender={1}
      maxToRenderPerBatch={2}
      onMomentumScrollEnd={(event) => {
        const to = Math.round(event.nativeEvent.contentOffset.x / width);
        const next = positions[to];
        if (next === undefined || next === at.position) return;
        scrolledTo.current = { index: to, width };
        setAt({ position: next, id: idAt(next) });
        const nearEdge =
          (to < EDGE && first > 0) ||
          (to >= positions.length - EDGE && end < total);
        if (nearEdge) setMiddle(next);
      }}
      renderItem={({ item: here }) => {
        const item = itemAt(here);
        const active = here === at.position;
        return item ? (
          <ViewerPage
            // Another item in the same place starts unzoomed.
            key={item.id}
            summary={item}
            width={width}
            height={height}
            active={active}
            onTap={page.onTap}
            onZoomedChange={page.onZoomedChange}
            onShown={active ? page.onShown : undefined}
          />
        ) : (
          <View style={[styles.loading, { width, height }]}>
            {retry ? (
              <Message
                onDark
                title="Couldn't load this photo"
                action={<Button title="Try again" onPress={retry} />}
              />
            ) : (
              <ActivityIndicator color="#ffffff" />
            )}
          </View>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  loading: { alignItems: 'center', justifyContent: 'center' },
});
