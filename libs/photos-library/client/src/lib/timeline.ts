import { type QueryKey, queryOptions } from '@tanstack/react-query';

import {
  type AlbumItemsPage,
  type ItemIdsQuery,
  type ListMonths,
  type SelectableItem,
  timeZoneSchema,
} from '@libs/photos-library-contracts';

/** What a square is: an item, or something of the app's own among them, such as a part of the album. */
export type TimelineSquare = SelectableItem & {
  /** False for the app's own: only items can be selected. */
  selectable?: false;
};

/** One of a page's squares. */
export type TimelineEntry<Other> =
  { type: 'item'; itemId: string } | { type: 'other'; other: Other };

/**
 * A page of a list's items, as an album's are, so `dropListedItems` takes items out of this too. With
 * squares of the app's own among them, `order` is where everything goes.
 */
export type TimelinePage<Other = never> = AlbumItemsPage & {
  order?: readonly TimelineEntry<Other>[];
};

/** How many squares each month has, newest first. */
export type TimelineMonths = {
  months: (ListMonths['months'][number] & {
    /** The IDs of those that are the app's own. */
    others?: readonly string[];
  })[];
};

/**
 * A list too long to load, for a grid that reads only what's on screen. `Other` is what it has besides
 * items, if anything.
 */
export type TimelineSource<Other extends { id: string } = never> = {
  /** False until there's a signed-in user to ask as. */
  ready: boolean;
  /**
   * What its months are kept under, and its items and their IDs: whatever changes the list invalidates
   * both.
   */
  monthsKey: QueryKey;
  itemsKey: QueryKey;
  months: (
    query: { timeZone: string },
    signal?: AbortSignal,
  ) => Promise<TimelineMonths>;
  /** A page of a month. */
  items: (
    query: { month: string; timeZone: string; page: number; pageSize: number },
    signal?: AbortSignal,
  ) => Promise<TimelinePage<Other>>;
  /** Every square in a range or a month, in order. */
  ids: (
    query: ItemIdsQuery,
    signal?: AbortSignal,
  ) => Promise<{ items: TimelineSquare[] }>;
};

/** How many items each of its months has. */
export function timelineMonths(
  source: Pick<TimelineSource, 'ready' | 'monthsKey' | 'months'>,
) {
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
