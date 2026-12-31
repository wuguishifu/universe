'use client';

import {
  type InfiniteData,
  keepPreviousData,
  type QueryClient,
  type QueryKey,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useMemo } from 'react';

import {
  ALBUM_PAGE_SIZE,
  type AlbumItemsPage,
  type AlbumItemSummary,
  type ListMonths,
} from '@libs/photos-library-contracts';

import { isNotFound } from './errors';
import { usePhotosLibraryService } from './photos-library-service';
import type { TimelineSource } from './timeline/source';
import { useSigningWindow } from './use-signing-window';

/**
 * Query keys, by what changes them: something that knows of a change (the web's live events, a
 * refresh) invalidates by these prefixes.
 * Media URLs are signed for a window, so each media query is keyed by the window too, and refetches
 * when the next starts.
 */
export const albumKeys = {
  all: ['album'] as const,
  albums: () => [...albumKeys.all, 'albums'] as const,
  bySlug: () => [...albumKeys.all, 'by-slug'] as const,
  items: (albumId?: string) =>
    [...albumKeys.all, 'items', ...(albumId ? [albumId] : [])] as const,
  item: () => [...albumKeys.all, 'item'] as const,
  uploads: () => [...albumKeys.all, 'uploads'] as const,
  /** For an app's queries of the user's own library, if it has one. */
  library: () => [...albumKeys.all, 'library'] as const,
};

export function useAlbums() {
  const { client, userId } = usePhotosLibraryService();
  const signingWindow = useSigningWindow();
  return useQuery({
    queryKey: [...albumKeys.albums(), signingWindow],
    queryFn: () => client.albums.list(),
    enabled: userId !== null,
  });
}

/** The album, or null when there's none by that slug. */
export function useAlbum(slug: string) {
  const { client, userId } = usePhotosLibraryService();
  const signingWindow = useSigningWindow();
  return useQuery({
    queryKey: [...albumKeys.bySlug(), slug, signingWindow],
    queryFn: () => orNull(() => client.albums.getBySlug({ params: { slug } })),
    enabled: userId !== null,
  });
}

/** A page of the album's items, from 1. */
export function useAlbumItems(
  albumId: string | undefined,
  page: number,
  { pageSize = ALBUM_PAGE_SIZE, enabled = true } = {},
) {
  const { client, userId } = usePhotosLibraryService();
  const signingWindow = useSigningWindow();
  return useQuery({
    queryKey: [...albumKeys.items(albumId), { page, pageSize }, signingWindow],
    queryFn: () =>
      client.albums.items({
        params: { albumId: albumId ?? '' },
        query: { page, pageSize },
      }),
    enabled: userId !== null && albumId !== undefined && enabled,
    // The page before stays up while this one loads, but only within the album: another album's
    // tiles would link to items that aren't in this one.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === albumId ? previous : undefined,
  });
}

/** All of the album's items, newest first, for a `Timeline`. */
export function useAlbumTimeline(albumId: string): TimelineSource {
  const { client, userId } = usePhotosLibraryService();
  const ready = userId !== null;
  return useMemo(() => {
    const params = { albumId };
    const key = [...albumKeys.items(albumId), 'timeline'];
    return {
      ready,
      monthsKey: [...key, 'months'],
      itemsKey: [...key, 'items'],
      months: (query, signal) =>
        client.albums.months({ params, query }, { signal }),
      items: (query, signal) =>
        client.albums.items({ params, query }, { signal }),
      ids: (query, signal) =>
        client.albums.itemIds({ params, query }, { signal }),
    };
  }, [client, ready, albumId]);
}

/**
 * The album's items a page at a time, for a list that loads more as it scrolls (a phone's grid).
 * Kept under the album's `items` key, so whatever refreshes its pages refreshes this too.
 */
export function useAlbumItemsInfinite(
  albumId: string | undefined,
  { pageSize = ALBUM_PAGE_SIZE } = {},
) {
  const { client, userId } = usePhotosLibraryService();
  const signingWindow = useSigningWindow();
  return useInfiniteQuery({
    queryKey: [
      ...albumKeys.items(albumId),
      'infinite',
      { pageSize },
      signingWindow,
    ],
    queryFn: ({ pageParam }) =>
      client.albums.items({
        params: { albumId: albumId ?? '' },
        query: { page: pageParam, pageSize },
      }),
    initialPageParam: 1,
    getNextPageParam: (last) =>
      last.page < last.pageCount ? last.page + 1 : undefined,
    enabled: userId !== null && albumId !== undefined,
  });
}

/**
 * Everything `useAlbumItemsInfinite` has loaded, each item once: new ones go first, so one added
 * between loading two pages pushes the end of the first onto the second.
 */
export function loadedItems<T extends { id: string } = AlbumItemSummary>(
  data: { pages: { items: T[] }[] } | undefined,
): T[] {
  const items = data?.pages.flatMap((page) => page.items) ?? [];
  return [...new Map(items.map((item) => [item.id, item])).values()];
}

/**
 * The item, or null when it's gone or not listed yet. An item can be in several albums: its neighbors
 * are those in the one with the slug `album`, or in another if it isn't there (see its `albumId`).
 */
export function useAlbumItem(
  itemId: string,
  album?: string,
  { enabled = true } = {},
) {
  const { client, userId } = usePhotosLibraryService();
  const signingWindow = useSigningWindow();
  return useQuery({
    queryKey: [...albumKeys.item(), itemId, { album }, signingWindow],
    queryFn: () =>
      orNull(() => client.items.get({ params: { itemId }, query: { album } })),
    enabled: enabled && userId !== null,
  });
}

/**
 * Where these uploads are (the caller's own; others are left out). A client without live events
 * passes `refetchInterval` to follow them.
 */
export function useUploadStatuses(
  uploadIds: string[],
  { refetchInterval }: { refetchInterval?: number } = {},
) {
  const { client, userId } = usePhotosLibraryService();
  return useQuery({
    queryKey: [...albumKeys.uploads(), uploadIds],
    queryFn: () => client.uploads.statuses({ body: { uploadIds } }),
    enabled: userId !== null && uploadIds.length > 0,
    placeholderData: keepPreviousData,
    refetchInterval,
  });
}

export function useCreateAlbum() {
  const { client } = usePhotosLibraryService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { title: string; happenedAt?: number }) =>
      client.albums.create({ body }),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: albumKeys.albums() }),
  });
}

export function useSetAlbumDate() {
  const { client } = usePhotosLibraryService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      albumId,
      happenedAt,
    }: {
      albumId: string;
      happenedAt: number | null;
    }) =>
      client.albums.update({
        params: { albumId },
        body: { happenedAt },
      }),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: albumKeys.albums() }),
        queryClient.invalidateQueries({ queryKey: albumKeys.bySlug() }),
      ]),
  });
}

/**
 * Takes items that left an album (deleted, or moved) out of its loaded pages at once, then refetches what
 * they change in the background. Counts stay as they were until then, so a page emptied here isn't
 * taken for one past the album's end.
 */
export function dropAlbumItems(
  queryClient: QueryClient,
  albumId: string,
  itemIds: readonly string[],
): void {
  dropListedItems(queryClient, albumKeys.items(albumId), itemIds);
  for (const queryKey of [
    albumKeys.items(albumId),
    albumKeys.item(),
    albumKeys.bySlug(),
    albumKeys.albums(),
    albumKeys.library(),
  ]) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

/** Takes items out of the loaded pages under `queryKey`, without refetching anything. */
export function dropListedItems(
  queryClient: QueryClient,
  queryKey: QueryKey,
  itemIds: readonly string[],
): void {
  const gone = new Set(itemIds);
  queryClient.setQueriesData<
    AlbumItemsPage | InfiniteData<AlbumItemsPage> | ListMonths
  >({ queryKey }, (data) => {
    // How many each month has is refetched.
    if (!data || 'months' in data) return data;
    return 'pages' in data
      ? { ...data, pages: data.pages.map((page) => without(page, gone)) }
      : without(data, gone);
  });
}

function without(
  page: AlbumItemsPage,
  gone: ReadonlySet<string>,
): AlbumItemsPage {
  return { ...page, items: page.items.filter((item) => !gone.has(item.id)) };
}

async function orNull<T>(load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}
