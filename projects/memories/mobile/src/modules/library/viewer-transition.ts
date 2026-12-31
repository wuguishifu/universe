import { useEffect, useSyncExternalStore } from 'react';
import { useWindowDimensions, type ViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { HEADER_HEIGHT } from './timeline/bars';

/** A box on screen, in the window's points. */
export type Rect = { x: number; y: number; width: number; height: number };

/**
 * What a grid and the viewer over it share, so an item can grow out of its square and shrink
 * back into it: where each square is, and which item the viewer is showing (its square is hidden,
 * since the viewer is drawing it). One viewer is open at a time, but each tab has a grid, and an item can
 * be in both: `listName` is which one (`viewed-list`).
 */
/** How long a claim to open the viewer holds if the viewer never takes it. */
const OPENING_CLAIM_MS = 1000;

const tiles = new Map<string, ViewInstance>();
let opening: Rect | undefined;
// When a square last started opening the viewer, until the viewer takes it.
let openingAt = 0;
type Showing = {
  listName: string;
  itemId: string;
  /** Which of the grid's squares it is, from 0, if it's in the grid. */
  position: number | undefined;
};
let showing: Showing | undefined;
const listeners = new Set<() => void>();

const tileKey = (listName: string, itemId: string) => `${listName} ${itemId}`;

/** Tracks a grid square as long as it's mounted: a ref callback. */
export function trackTile(listName: string, itemId: string) {
  const key = tileKey(listName, itemId);
  return (view: ViewInstance | null) => {
    if (!view) return;
    tiles.set(key, view);
    return () => {
      if (tiles.get(key) === view) tiles.delete(key);
    };
  };
}

/** Where the item's square is now, or nothing when it isn't mounted. */
export function measureTile(
  listName: string,
  itemId: string,
): Promise<Rect | undefined> {
  const view = tiles.get(tileKey(listName, itemId));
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
export function setShowingItem(next: Showing | undefined) {
  if (
    showing?.listName === next?.listName &&
    showing?.itemId === next?.itemId &&
    showing?.position === next?.position
  ) {
    return;
  }
  showing = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether the viewer is showing this item: its square is left empty for it. */
export function useIsShowing(listName: string, itemId: string | undefined) {
  return useSyncExternalStore(
    subscribe,
    () =>
      itemId !== undefined &&
      showing?.listName === listName &&
      showing.itemId === itemId,
  );
}

/** What it's showing of this grid's, if it's over it. */
function useShowingItem(listName: string) {
  return useSyncExternalStore(subscribe, () =>
    showing?.listName === listName ? showing : undefined,
  );
}

/**
 * Keeps the item the viewer is showing on screen in the grid under it, so swiping to another item and
 * closing shrinks it into its own square, as Photos does. `scrollTo` puts the square at a position in
 * the middle of the screen.
 */
export function useFollowViewer(
  listName: string,
  scrollTo: (position: number) => void,
) {
  const current = useShowingItem(listName);
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  useEffect(() => {
    if (current?.position === undefined) return;
    const { itemId, position } = current;
    void measureTile(listName, itemId).then((rect) => {
      // Under the header or the home indicator counts as off screen.
      const top = insets.top + HEADER_HEIGHT;
      const bottom = height - insets.bottom;
      if (rect && rect.y >= top && rect.y + rect.height <= bottom) return;
      scrollTo(position);
    });
    // Only when the viewer moves to another item.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);
}
