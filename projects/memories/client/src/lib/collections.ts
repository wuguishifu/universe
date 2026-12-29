'use client';

import { ORPCError } from '@orpc/client';
import {
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import {
  albumKeys,
  dropListedItems,
  isNotFound,
  useSigningWindow,
} from '@libs/photos-library-client';
import {
  ALBUM_PAGE_SIZE,
  type AlbumEntriesPage,
  type AlbumItemsPage,
  type Collection,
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

/** A page of a collection's items, from 1. It needs the album's ID, which the collection has. */
export function useCollectionItems(
  albumId: string,
  collectionId: string,
  page: number,
) {
  const { client, userId } = useMemoriesService();
  const signingWindow = useSigningWindow();
  return useQuery({
    queryKey: [
      ...collectionKeys.items(albumId, collectionId),
      page,
      signingWindow,
    ],
    queryFn: () =>
      client.collections.items({
        params: { collectionId },
        query: { page, pageSize: ALBUM_PAGE_SIZE },
      }),
    enabled: userId !== null,
    // The page before stays up while this one loads, but not another collection's.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[4] === collectionId ? previous : undefined,
  });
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

/**
 * A page of an album with its collections among its other items. `items` are those, as in the album's
 * own pages, so `dropListedItems` takes items out of this too; `order` is where everything goes.
 */
export type AlbumEntriesData = AlbumItemsPage & {
  order: (
    | { type: 'item'; itemId: string }
    | { type: 'collection'; collection: Collection }
  )[];
};

export function toEntriesData({
  entries,
  ...page
}: AlbumEntriesPage): AlbumEntriesData {
  return {
    ...page,
    items: entries.flatMap((entry) =>
      entry.type === 'item' ? [entry.item] : [],
    ),
    order: entries.map((entry) =>
      entry.type === 'item'
        ? { type: 'item', itemId: entry.item.id }
        : { type: 'collection', collection: entry.collection },
    ),
  };
}

/** What's on the page, in order, without items that have been dropped from it. */
export function entriesOf({
  items,
  order,
}: Pick<AlbumEntriesData, 'items' | 'order'>): AlbumEntriesPage['entries'] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return order.flatMap((entry): AlbumEntriesPage['entries'] => {
    if (entry.type === 'collection') return [entry];
    const item = byId.get(entry.itemId);
    return item ? [{ type: 'item', item }] : [];
  });
}

/** A page of an album with each collection as one thing in it, from 1. */
export function useAlbumEntries(
  albumId: string,
  page: number,
  { enabled = true } = {},
) {
  const { client, userId } = useMemoriesService();
  const signingWindow = useSigningWindow();
  return useQuery({
    queryKey: [...collectionKeys.entries(albumId), page, signingWindow],
    queryFn: async () =>
      toEntriesData(
        await client.albums.entries({
          params: { albumId },
          query: { page, pageSize: ALBUM_PAGE_SIZE },
        }),
      ),
    enabled: enabled && userId !== null,
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === albumId ? previous : undefined,
  });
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
 * `onProgress` how many of `itemIds`, from the first, are in after each batch.
 */
export function useGroupItems(
  albumId: string,
  {
    onCreated,
    onProgress,
  }: {
    onCreated: (collectionId: string) => void;
    onProgress: (grouped: number) => void;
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
        onProgress(i + batch.length);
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
