'use client';

import { ORPCError } from '@orpc/client';
import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { useMemo } from 'react';

import {
  albumKeys,
  dropListedItems,
  isNotFound,
  type TimelinePage,
  type TimelineMonths,
  type TimelineSource,
  type TimelineSquare,
  useSigningWindow,
} from '@libs/photos-library-client';
import {
  ALBUM_PAGE_SIZE,
  type AlbumEntriesPage,
  type AlbumEntryIds,
  type AlbumEntryMonths,
  type Collection,
  type CollectionsPage,
  MAX_ALBUM_PAGE_SIZE,
  MAX_COLLECTION_ITEMS,
} from '@projects/memories-contracts';

import { useMemoriesService } from './memories-service';

/** Under the library's keys, so whatever refreshes an album refreshes what's grouped in it. */
export const collectionKeys = {
  /** Lists of collections, in one album or all of them. */
  lists: () => [...albumKeys.albums(), 'collections'] as const,
  one: () => [...albumKeys.bySlug(), 'collection'] as const,
  entries: (albumId?: string) =>
    [...albumKeys.items(albumId), 'entries'] as const,
  items: (albumId: string | undefined, collectionId: string) =>
    [...albumKeys.items(albumId), 'collection', collectionId] as const,
};

/** A page of every collection the user can see, from 1, newest first. */
export function useCollections(page: number) {
  const { client, userId } = useMemoriesService();
  const signingWindow = useSigningWindow();
  return useQuery({
    queryKey: [...collectionKeys.lists(), 'page', page, signingWindow],
    queryFn: () =>
      client.collections.list({ query: { page, pageSize: ALBUM_PAGE_SIZE } }),
    enabled: userId !== null,
    placeholderData: (previous) => previous,
  });
}

/** Every collection the user can see, newest first, more of them with each `fetchNextPage`. */
export function useCollectionPages() {
  const { client, userId } = useMemoriesService();
  const signingWindow = useSigningWindow();
  return useInfiniteQuery({
    queryKey: [...collectionKeys.lists(), 'pages', signingWindow],
    queryFn: ({ pageParam }) =>
      client.collections.list({
        query: { page: pageParam, pageSize: ALBUM_PAGE_SIZE },
      }),
    initialPageParam: 1,
    getNextPageParam: ({ page, pageCount }) =>
      page < pageCount ? page + 1 : undefined,
    select: joinPages,
    enabled: userId !== null,
    placeholderData: (previous) => previous,
  });
}

/** The pages as one list. By ID, in case one moved to the next page between reading them. */
export function joinPages({
  pages,
}: Pick<InfiniteData<CollectionsPage>, 'pages'>): {
  total: number;
  collections: Collection[];
} {
  const found = new Map<string, Collection>();
  for (const { collections } of pages) {
    for (const collection of collections) found.set(collection.id, collection);
  }
  return { total: pages.at(-1)?.total ?? 0, collections: [...found.values()] };
}

/** Every collection of an album, newest first. */
export function useAlbumCollections(albumId: string) {
  const { client, userId } = useMemoriesService();
  const signingWindow = useSigningWindow();
  return useQuery({
    queryKey: [...collectionKeys.lists(), 'album', albumId, signingWindow],
    queryFn: async () => {
      const found = new Map<string, Collection>();
      for (let page = 1, pageCount = 1; page <= pageCount; page++) {
        const result = await client.collections.list({
          query: { albumId, page, pageSize: MAX_ALBUM_PAGE_SIZE },
        });
        // By ID, in case one moved to the next page meanwhile.
        for (const collection of result.collections) {
          found.set(collection.id, collection);
        }
        pageCount = result.pageCount;
      }
      return [...found.values()];
    },
    enabled: userId !== null,
  });
}

/** The collection, or null when it's gone, or in an album the user can't see. */
export function useCollection(collectionId: string) {
  const { client, userId } = useMemoriesService();
  const signingWindow = useSigningWindow();
  return useQuery({
    queryKey: [...collectionKeys.one(), collectionId, signingWindow],
    queryFn: () =>
      orNull(() => client.collections.get({ params: { collectionId } })),
    enabled: userId !== null,
  });
}

/** All of a collection's items, newest first, for a `Timeline`. */
export function useCollectionTimeline({
  id: collectionId,
  album: { id: albumId },
}: Pick<Collection, 'id' | 'album'>): TimelineSource {
  const { client, userId } = useMemoriesService();
  const ready = userId !== null;
  return useMemo(() => {
    const params = { collectionId };
    const key = collectionKeys.items(albumId, collectionId);
    return {
      ready,
      monthsKey: [...key, 'months'],
      itemsKey: [...key, 'items'],
      months: (query, signal) =>
        client.collections.months({ params, query }, { signal }),
      items: (query, signal) =>
        client.collections.items({ params, query }, { signal }),
      ids: (query, signal) =>
        client.collections.itemIds({ params, query }, { signal }),
    };
  }, [client, ready, albumId, collectionId]);
}

/** One of a collection's items and its neighbors in it, or null when it isn't in it. */
export function useCollectionItem(collectionId: string, itemId: string) {
  const { client, userId } = useMemoriesService();
  const signingWindow = useSigningWindow();
  return useQuery({
    queryKey: [
      ...albumKeys.item(),
      'collection',
      collectionId,
      itemId,
      signingWindow,
    ],
    queryFn: () =>
      orNull(() =>
        client.collections.item({ params: { collectionId, itemId } }),
      ),
    enabled: userId !== null,
  });
}

/** All of an album, newest first, with each collection as one square in it, for a `Timeline`. */
export function useEntriesTimeline(
  albumId: string,
): TimelineSource<Collection> {
  const { client, userId } = useMemoriesService();
  const ready = userId !== null;
  return useMemo(() => {
    const params = { albumId };
    const key = collectionKeys.entries(albumId);
    return {
      ready,
      monthsKey: [...key, 'months'],
      itemsKey: [...key, 'items'],
      months: async (query, signal) =>
        toTimelineMonths(
          await client.albums.entryMonths({ params, query }, { signal }),
        ),
      items: async (query, signal) =>
        toTimelinePage(
          await client.albums.entries({ params, query }, { signal }),
        ),
      ids: async (query, signal) =>
        toTimelineSquares(
          await client.albums.entryIds({ params, query }, { signal }),
        ),
    };
  }, [client, ready, albumId]);
}

export function toTimelinePage({
  entries,
  ...page
}: AlbumEntriesPage): TimelinePage<Collection> {
  return {
    ...page,
    items: entries.flatMap((entry) =>
      entry.type === 'item' ? [entry.item] : [],
    ),
    order: entries.map((entry) =>
      entry.type === 'item'
        ? { type: 'item', itemId: entry.item.id }
        : { type: 'other', other: entry.collection },
    ),
  };
}

function toTimelineMonths({ months }: AlbumEntryMonths): TimelineMonths {
  return {
    months: months.map(({ collectionIds, ...month }) => ({
      ...month,
      others: collectionIds,
    })),
  };
}

function toTimelineSquares({ entries }: AlbumEntryIds): {
  items: TimelineSquare[];
} {
  return {
    items: entries.map((entry) =>
      entry.type === 'item'
        ? { id: entry.id, canDelete: entry.canDelete }
        : { id: entry.id, canDelete: false, selectable: false },
    ),
  };
}

/** One of an album's items, with its neighbors among those in no collection, or null. */
export function useEntryItem(
  albumId: string | undefined,
  itemId: string,
  { enabled = true } = {},
) {
  const { client, userId } = useMemoriesService();
  const signingWindow = useSigningWindow();
  return useQuery({
    queryKey: [...albumKeys.item(), 'entry', albumId, itemId, signingWindow],
    queryFn: () =>
      orNull(() =>
        client.albums.entryItem({
          params: { albumId: albumId ?? '', itemId },
        }),
      ),
    enabled: enabled && userId !== null && albumId !== undefined,
  });
}

/** Refetches what a collection's change shows up in. Resolves once the album's open pages have it. */
async function refreshCollections(
  queryClient: QueryClient,
  albumId: string,
): Promise<void> {
  for (const queryKey of [
    albumKeys.item(),
    collectionKeys.one(),
    collectionKeys.lists(),
  ]) {
    void queryClient.invalidateQueries({ queryKey });
  }
  await queryClient.invalidateQueries({ queryKey: albumKeys.items(albumId) });
}

/** Makes a collection in an album, with nothing in it yet. */
export function useCreateCollection(albumId: string) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (title: string) =>
      client.collections.create({ body: { albumId, title } }),
    onSuccess: () => {
      void refreshCollections(queryClient, albumId);
    },
  });
}

/**
 * Puts an album's items in one of its collections, out of any other: one it has (`collectionId`), or a
 * new one (`title`). It's done once the album's pages show it. Many go in batches, so it can fail
 * partway: `onCreated` gets a new one's ID as soon as it's made, to try again with instead, and
 * `onBatch` is called after each.
 */
export function useGroupItems(
  albumId: string,
  {
    onCreated,
    onBatch,
  }: {
    onCreated: (collectionId: string) => void;
    onBatch: () => void;
  },
) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      itemIds,
      to,
    }: {
      itemIds: string[];
      to: { collectionId: string } | { title: string };
    }) => {
      let collectionId = 'collectionId' in to ? to.collectionId : null;
      for (let i = 0; i < itemIds.length; i += MAX_COLLECTION_ITEMS) {
        const batch = itemIds.slice(i, i + MAX_COLLECTION_ITEMS);
        if (collectionId === null) {
          const { id } = await client.collections.create({
            body: {
              albumId,
              title: 'title' in to ? to.title : '',
              itemIds: batch,
            },
          });
          collectionId = id;
          onCreated(id);
        } else {
          await client.collections.addItems({
            params: { collectionId },
            body: { itemIds: batch },
          });
        }
        onBatch();
      }
    },
    // Awaited, so what's grouped doesn't flash away before its collection is there.
    onSettled: () => refreshCollections(queryClient, albumId),
  });
}

/**
 * Takes items out of a collection; they stay in the album. They leave its loaded pages at once.
 * `onBatch` gets how many each batch took out.
 */
export function useUngroupItems(
  { id: collectionId, album }: Pick<Collection, 'id' | 'album'>,
  onBatch?: (removed: number) => void,
) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (itemIds: string[]) => {
      for (let i = 0; i < itemIds.length; i += MAX_COLLECTION_ITEMS) {
        const batch = itemIds.slice(i, i + MAX_COLLECTION_ITEMS);
        const { removed } = await client.collections.removeItems({
          params: { collectionId },
          body: { itemIds: batch },
        });
        dropListedItems(
          queryClient,
          collectionKeys.items(album.id, collectionId),
          batch,
        );
        void refreshCollections(queryClient, album.id);
        onBatch?.(removed);
      }
    },
  });
}

export function useRenameCollection({
  id: collectionId,
  album,
}: Pick<Collection, 'id' | 'album'>) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (title: string) =>
      client.collections.update({ params: { collectionId }, body: { title } }),
    onSuccess: () => {
      void refreshCollections(queryClient, album.id);
    },
  });
}

/** Deletes a collection, and none of its items. */
export function useDeleteCollection({
  id: collectionId,
  album,
}: Pick<Collection, 'id' | 'album'>) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await client.collections.delete({ params: { collectionId } });
    },
    onSuccess: () => {
      void refreshCollections(queryClient, album.id);
    },
  });
}

const MESSAGES: Partial<Record<string, string>> = {
  empty_title: 'Give it a name.',
  title_too_long: 'That name is too long.',
  not_found: "It's gone, or its album isn't shared with you anymore.",
  UNAUTHORIZED: "You're signed out.",
};

/** What went wrong making or changing a collection, to show. */
export function describeCollectionError(error: unknown): string {
  if (error instanceof ORPCError) {
    const message = MESSAGES[error.code];
    if (message) return message;
  }
  return 'Something went wrong. Try again?';
}

async function orNull<T>(load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch (error) {
    if (isNotFound(error)) return null;
    throw error;
  }
}
