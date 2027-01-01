import { useSyncExternalStore } from 'react';

import type {
  Months,
  ShownMonth,
  TimelineSource,
} from '@libs/photos-library-client';

/** What a grid shows, for the viewer over it to go through in the same order. */
export type ViewedList = {
  source: TimelineSource<{ id: string }>;
  timeZone: string;
  shown: readonly ShownMonth[];
  latest: Months;
};

/** The library's grid, its favorites', an album's, and a collection's. */
export const LIBRARY_LIST = 'library';
export const FAVORITES_LIST = 'favorites';
export const albumList = (slug: string) => `album ${slug}`;
export const collectionList = (id: string) => `collection ${id}`;

const lists = new Map<string, ViewedList>();
const listeners = new Set<() => void>();

/** Keeps what the grid `name` shows here, as long as it's open, or takes it away without a list. */
export function setViewedList(name: string, list: ViewedList | undefined) {
  if (list) lists.set(name, list);
  else lists.delete(name);
  for (const listener of listeners) listener();
}

/** What the grid `name` shows now, or nothing if it isn't open (a link to one of its items). */
export function useViewedList(name: string): ViewedList | undefined {
  return useSyncExternalStore(subscribe, () => lists.get(name));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
