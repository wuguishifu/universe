import { type QueryKey, queryOptions } from '@tanstack/react-query';

import {
  type AlbumItemsPage,
  type ItemIdsQuery,
  type ListMonths,
  type SelectableItems,
  timeZoneSchema,
} from '@libs/photos-library-contracts';

/** A list too long to load, for a grid that reads only what's on screen. */
export type TimelineSource = {
  /** False until there's a signed-in user to ask as. */
  ready: boolean;
  /**
   * What its months are kept under, and its items and their IDs: whatever changes the list invalidates
   * both. They're apart because `dropListedItems` can take items out of the second, not the first.
   */
  monthsKey: QueryKey;
  itemsKey: QueryKey;
  months: (
    query: { timeZone: string },
    signal?: AbortSignal,
  ) => Promise<ListMonths>;
  /** A page of a month. */
  items: (
    query: { month: string; timeZone: string; page: number; pageSize: number },
    signal?: AbortSignal,
  ) => Promise<AlbumItemsPage>;
  ids: (query: ItemIdsQuery, signal?: AbortSignal) => Promise<SelectableItems>;
};

/** How many items each of its months has. */
export function timelineMonths(source: TimelineSource) {
  const timeZone = viewerTimeZone();
  return queryOptions({
    queryKey: [...source.monthsKey, timeZone],
    queryFn: ({ signal }) => source.months({ timeZone }, signal),
    enabled: source.ready,
  });
}

/** Whose months to ask for: the viewer's, or UTC if their system won't say. */
export function viewerTimeZone(): string {
  const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
  return timeZoneSchema.safeParse(timeZone).success ? timeZone : 'UTC';
}
