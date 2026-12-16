'use client';

import { useMemo, useState } from 'react';

import type { AlbumItemSummary } from '@libs/photos-library-contracts';

/** What's selected in an album's grid, by ID in the order it was, and where a range starts from. */
export type SelectionState = {
  items: ReadonlyMap<string, AlbumItemSummary>;
  /** The item last selected or unselected. */
  anchor: string | null;
};

export const EMPTY_SELECTION: SelectionState = {
  items: new Map(),
  anchor: null,
};

/** Selects the item, or unselects it. */
export function toggleItem(
  { items }: SelectionState,
  item: AlbumItemSummary,
): SelectionState {
  const next = new Map(items);
  if (!next.delete(item.id)) next.set(item.id, item);
  return { items: next, anchor: item.id };
}

/** Selects all of these, beside what's already selected. */
export function addItems(
  { items, anchor }: SelectionState,
  added: readonly AlbumItemSummary[],
): SelectionState {
  return {
    items: new Map([
      ...items,
      ...added.map((item) => [item.id, item] as const),
    ]),
    anchor,
  };
}

/**
 * Selects everything in `list` from the last item touched through this one, as a shift-click does.
 * When that one isn't in `list` (it's on another page), this only toggles the item.
 */
export function extendTo(
  state: SelectionState,
  item: AlbumItemSummary,
  list: readonly AlbumItemSummary[],
): SelectionState {
  const from = list.findIndex((other) => other.id === state.anchor);
  const to = list.findIndex((other) => other.id === item.id);
  if (from < 0 || to < 0) return toggleItem(state, item);
  const range = list.slice(Math.min(from, to), Math.max(from, to) + 1);
  return { ...addItems(state, range), anchor: item.id };
}

export type ItemSelection = {
  /** Whether the grid is selecting: a tap selects an item rather than opening it. */
  active: boolean;
  items: AlbumItemSummary[];
  has: (itemId: string) => boolean;
  /** Starts selecting, with `item` selected if there's one. */
  start: (item?: AlbumItemSummary) => void;
  toggle: (item: AlbumItemSummary) => void;
  add: (items: readonly AlbumItemSummary[]) => void;
  extendTo: (item: AlbumItemSummary, list: readonly AlbumItemSummary[]) => void;
  /** Stops selecting, and forgets what was selected. */
  end: () => void;
};

/**
 * Selecting items in an album's grid, to do something with them all. It holds the items rather than
 * their IDs, so what's selected on another page is still known.
 */
export function useItemSelection(): ItemSelection {
  const [state, setState] = useState<SelectionState | null>(null);
  return useMemo(() => {
    const change = (next: (state: SelectionState) => SelectionState) =>
      setState((current) => next(current ?? EMPTY_SELECTION));
    return {
      active: state !== null,
      items: state ? [...state.items.values()] : [],
      has: (itemId) => state?.items.has(itemId) ?? false,
      start: (item) =>
        setState(item ? toggleItem(EMPTY_SELECTION, item) : EMPTY_SELECTION),
      toggle: (item) => change((current) => toggleItem(current, item)),
      add: (items) => change((current) => addItems(current, items)),
      extendTo: (item, list) =>
        change((current) => extendTo(current, item, list)),
      end: () => setState(null),
    };
  }, [state]);
}
