'use client';

import { useQuery } from '@tanstack/react-query';

import {
  albumKeys,
  expect,
  ServiceRequestError,
  useSigningWindow,
} from '@libs/photos-library-client';
import { ALBUM_PAGE_SIZE } from '@projects/memories-contracts';

import { useMemoriesService } from './memories-service';

/** Under `albumKeys.library()`, which the library's live events invalidate. */
export const libraryKeys = {
  items: () => [...albumKeys.library(), 'items'] as const,
  item: () => [...albumKeys.library(), 'item'] as const,
};

/**
 * A page of everything the user uploaded, from 1, newest first; `unfiled` is what's in none of their
 * albums or threads. */
export function useLibraryItems(
  page: number,
  {
    unfiled,
    pageSize = ALBUM_PAGE_SIZE,
  }: { unfiled: boolean; pageSize?: number },
) {
  const { client, userId } = useMemoriesService();
  const signingWindow = useSigningWindow();
  return useQuery({
    queryKey: [
      ...libraryKeys.items(),
      unfiled,
      { page, pageSize },
      signingWindow,
    ],
    queryFn: async () =>
      expect(
        await client.library.items({
          query: { page, pageSize, unfiled: unfiled ? 'true' : 'false' },
        }),
        200,
      ),
    enabled: userId !== null,
    // The page before stays up while this one loads, but not the other filter's.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[3] === unfiled ? previous : undefined,
  });
}

/** One of the user's items and its neighbors in that list, or null when it's gone or not theirs. */
export function useLibraryItem(
  itemId: string,
  { unfiled }: { unfiled: boolean },
) {
  const { client, userId } = useMemoriesService();
  const signingWindow = useSigningWindow();
  return useQuery({
    queryKey: [...libraryKeys.item(), itemId, unfiled, signingWindow],
    queryFn: async () => {
      try {
        return expect(
          await client.library.item({
            params: { itemId },
            query: { unfiled: unfiled ? 'true' : 'false' },
          }),
          200,
        );
      } catch (error) {
        if (error instanceof ServiceRequestError && error.status === 404) {
          return null;
        }
        throw error;
      }
    },
    enabled: userId !== null,
  });
}

/** Things in runs dated the same month, in local time, keeping their order. */
export function byMonth<T>(
  things: readonly T[],
  dateOf: (thing: T) => number,
): { key: string; date: number; items: T[] }[] {
  const months: { key: string; date: number; items: T[] }[] = [];
  for (const thing of things) {
    const at = dateOf(thing);
    const date = new Date(at);
    const key = `${date.getFullYear()}-${date.getMonth() + 1}`;
    const last = months.at(-1);
    if (last?.key === key) last.items.push(thing);
    else months.push({ key, date: at, items: [thing] });
  }
  return months;
}
