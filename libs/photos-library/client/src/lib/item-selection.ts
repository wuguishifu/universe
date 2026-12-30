'use client';

import { useMemo, useState } from 'react';

import type { SelectableItem } from '@libs/photos-library-contracts';

/** What's selected in an album's grid, by ID in the order it was, and where a range starts from. */
export type SelectionState = {
  items: ReadonlyMap<string, SelectableItem>;
  /** The item last selected or unselected. */
  anchor: string | null;
  /** While dragging across the grid: where that started, and what was selected before it. */
  drag?: {
    from: SelectableItem;
    before: ReadonlyMap<string, SelectableItem>;
  };
};

export const EMPTY_SELECTION: SelectionState = {
  items: new Map(),
  anchor: null,
};

/** Selects the item, or unselects it. */
export function toggleItem(
  { items }: SelectionState,
  item: SelectableItem,
): SelectionState {
  const next = new Map(items);
  if (!next.delete(item.id)) next.set(item.id, item);
  return { items: next, anchor: item.id };
}

/** Selects all of these, beside what's already selected. */
export function addItems(
  { items, anchor }: SelectionState,
  added: readonly SelectableItem[],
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
  item: SelectableItem,
  list: readonly SelectableItem[],
): SelectionState {
  const from = list.findIndex((other) => other.id === state.anchor);
  const to = list.findIndex((other) => other.id === item.id);
  if (from < 0 || to < 0) return toggleItem(state, item);
  const range = list.slice(Math.min(from, to), Math.max(from, to) + 1);
  return { ...addItems(state, range), anchor: item.id };
}

/** Starts a drag across the grid from this item. */
export function startDrag(
  state: SelectionState,
  item: SelectableItem,
): SelectionState {
  return dragTo({ ...state, drag: { from: item, before: state.items } }, item, [
    item,
  ]);
}

/**
 * Takes the drag to this item: everything in `list` between it and where the drag started is
 * selected, or unselected if the drag started on a selected item. What the drag has come back from is
 * as it was before.
 */
export function dragTo(
  state: SelectionState,
  item: SelectableItem,
  list: readonly SelectableItem[],
): SelectionState {
  const { drag } = state;
  if (!drag) return state;
  const from = list.findIndex((other) => other.id === drag.from.id);
  const to = list.findIndex((other) => other.id === item.id);
  if (from < 0 || to < 0) return state;
  const selects = !drag.before.has(drag.from.id);
  const items = new Map(drag.before);
  for (const other of list.slice(Math.min(from, to), Math.max(from, to) + 1)) {
    if (selects) items.set(other.id, other);
    else items.delete(other.id);
  }
  return { items, anchor: item.id, drag };
}

/** Selects a range or a month the service gave, and starts the next range from `anchor`. */
export function addRange(
  state: SelectionState,
  range: readonly SelectableItem[],
  anchor: string | null,
): SelectionState {
  return { ...addItems(state, range), anchor };
}

export function removeItems(
  { items, anchor }: SelectionState,
  itemIds: readonly string[],
): SelectionState {
  const next = new Map(items);
  for (const id of itemIds) next.delete(id);
  return { items: next, anchor };
}

export function endDrag({ items, anchor }: SelectionState): SelectionState {
  return { items, anchor };
}

/** What to do to a selection. These stay the same as it changes. */
type SelectionActions = {
  /** Starts selecting, with `item` selected if there's one. */
  start: (item?: SelectableItem) => void;
  toggle: (item: SelectableItem) => void;
  add: (items: readonly SelectableItem[]) => void;
  extendTo: (item: SelectableItem, list: readonly SelectableItem[]) => void;
  /** `addRange`, unless selecting stopped while the service was asked for it. */
  addRange: (range: readonly SelectableItem[], anchor: string | null) => void;
  remove: (itemIds: readonly string[]) => void;
  /** A finger dragged across the grid (`dragTo`): `startDrag`, `dragTo` as it goes, `endDrag`. */
  startDrag: (item: SelectableItem) => void;
  dragTo: (item: SelectableItem, list: readonly SelectableItem[]) => void;
  endDrag: () => void;
  /** Stops selecting, and forgets what was selected. */
  end: () => void;
};

export type ItemSelection = SelectionActions & {
  /** Whether the grid is selecting: a tap selects an item rather than opening it. */
  active: boolean;
  items: SelectableItem[];
  /** Where a range would start from. */
  anchor: string | null;
  has: (itemId: string) => boolean;
};

/**
 * Selecting items in a grid, to do something with them all. It holds each one's ID and what may be done
 * with it, so it can have more than the grid has loaded.
 */
export function useItemSelection(): ItemSelection {
  const [state, setState] = useState<SelectionState | null>(null);
  const actions = useMemo((): SelectionActions => {
    const change = (next: (state: SelectionState) => SelectionState) =>
      setState((current) => next(current ?? EMPTY_SELECTION));
    return {
      start: (item) =>
        setState(item ? toggleItem(EMPTY_SELECTION, item) : EMPTY_SELECTION),
      toggle: (item) => change((current) => toggleItem(current, item)),
      add: (items) => change((current) => addItems(current, items)),
      extendTo: (item, list) =>
        change((current) => extendTo(current, item, list)),
      addRange: (range, anchor) =>
        setState((current) => current && addRange(current, range, anchor)),
      remove: (itemIds) => change((current) => removeItems(current, itemIds)),
      startDrag: (item) => change((current) => startDrag(current, item)),
      dragTo: (item, list) => change((current) => dragTo(current, item, list)),
      // Nothing to end if selecting ended first.
      endDrag: () => setState((current) => current && endDrag(current)),
      end: () => setState(null),
    };
  }, []);
  return useMemo(
    () => ({
      ...actions,
      active: state !== null,
      items: state ? [...state.items.values()] : [],
      anchor: state?.anchor ?? null,
      has: (itemId) => state?.items.has(itemId) ?? false,
    }),
    [actions, state],
  );
}
