import { useEffect, useSyncExternalStore, type RefObject } from 'react';
import {
  type FlatList,
  useWindowDimensions,
  type ViewInstance,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

/** A box on screen, in the window's points. */
export type Rect = { x: number; y: number; width: number; height: number };

/**
 * What the album grid and the viewer over it share, so an item can grow out of its square and shrink
 * back into it: where each square is, and which item the viewer is showing (its square is hidden,
 * since the viewer is drawing it). One viewer is open at a time.
 */
/** How long a claim to open the viewer holds if the viewer never takes it. */
const OPENING_CLAIM_MS = 1000;

const tiles = new Map<string, ViewInstance>();
let opening: Rect | undefined;
// When a square last started opening the viewer, until the viewer takes it.
let openingAt = 0;
let showing: string | undefined;
const listeners = new Set<() => void>();

/** Tracks a grid square as long as it's mounted: a ref callback. */
export function trackTile(itemId: string) {
  return (view: ViewInstance | null) => {
    if (!view) return;
    tiles.set(itemId, view);
    return () => {
      if (tiles.get(itemId) === view) tiles.delete(itemId);
    };
  };
}

/** Where the item's square is now, or nothing when it isn't mounted. */
export function measureTile(itemId: string): Promise<Rect | undefined> {
  const view = tiles.get(itemId);
  if (!view) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    view.measureInWindow((x, y, width, height) =>
      resolve(width > 0 && height > 0 ? { x, y, width, height } : undefined),
    );
  });
}

/**
 * Claims the viewer for a square about to open it, unless another tap already has and the viewer
 * isn't up yet: a second tap would open a second viewer over the first.
 */
export function claimOpening() {
  if (Date.now() - openingAt < OPENING_CLAIM_MS) return false;
  openingAt = Date.now();
  return true;
}

/** Where the viewer about to open starts from: set by the square that opens it. */
export function setOpeningRect(rect: Rect | undefined) {
  opening = rect;
}

/** Read once by the viewer as it opens, so a viewer opened any other way starts from nowhere. */
export function takeOpeningRect() {
  const rect = opening;
  opening = undefined;
  openingAt = 0;
  return rect;
}

/** The item the viewer is showing, or nothing once it's closed. */
export function setShowingItem(itemId: string | undefined) {
  if (showing === itemId) return;
  showing = itemId;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether the viewer is showing this item: its square is left empty for it. */
export function useIsShowing(itemId: string) {
  return useSyncExternalStore(subscribe, () => showing === itemId);
}

function useShowingItem() {
  return useSyncExternalStore(subscribe, () => showing);
}

/**
 * Keeps the item the viewer is showing on screen in the grid under it, so swiping to another item and
 * closing shrinks it into its own square, as Photos does.
 */
export function useFollowViewer<T>(
  ref: RefObject<FlatList<T> | null>,
  ids: string[],
  columns: number,
) {
  const itemId = useShowingItem();
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (!itemId) return;
    const index = ids.indexOf(itemId);
    if (index < 0) return;
    void measureTile(itemId).then((rect) => {
      // Under the header or the home indicator counts as off screen.
      const top = insets.top + 52;
      const bottom = height - insets.bottom;
      if (rect && rect.y >= top && rect.y + rect.height <= bottom) return;
      // The list's rows are its items: each holds `columns` squares.
      ref.current?.scrollToIndex({
        index: Math.floor(index / columns),
        viewPosition: 0.5,
        animated: false,
      });
    });
    // Only when the viewer moves to another item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);
}
