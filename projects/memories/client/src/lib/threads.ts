'use client';

import {
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import {
  albumKeys,
  expect,
  ServiceRequestError,
  useSigningWindow,
} from '@libs/photos-library-client';
import type { Thread, ThreadItemRole } from '@projects/memories-contracts';

import { useMemoriesService } from './memories-service';
import type { ThreadArrangement } from './thread-items';

/** Under `albumKeys.library()`, which the live events for what's the user's own invalidate. */
export const threadKeys = {
  all: () => [...albumKeys.library(), 'threads'] as const,
  list: () => [...threadKeys.all(), 'list'] as const,
  thread: (threadId: string) =>
    [...threadKeys.all(), 'thread', threadId] as const,
};

/** What can be said about a thread. */
export type ThreadFields = {
  title?: string | null;
  note?: string;
  people?: string[];
  happenedAt?: number | null;
};

export type ThreadItemToAdd = { itemId: string; role: ThreadItemRole };

/** A page of the user's threads, from 1, newest first. */
export function useThreads(page: number) {
  const { client, userId } = useMemoriesService();
  const signingWindow = useSigningWindow();
  return useQuery({
    queryKey: [...threadKeys.list(), page, signingWindow],
    queryFn: async () =>
      expect(await client.threads.list({ query: { page } }), 200),
    enabled: userId !== null,
    placeholderData: (previous) => previous,
  });
}

/** The user's threads a page at a time, newest first, for a list that loads more. */
export function useThreadsInfinite() {
  const { client, userId } = useMemoriesService();
  const signingWindow = useSigningWindow();
  return useInfiniteQuery({
    queryKey: [...threadKeys.list(), 'infinite', signingWindow],
    queryFn: async ({ pageParam }) =>
      expect(await client.threads.list({ query: { page: pageParam } }), 200),
    initialPageParam: 1,
    getNextPageParam: (last) =>
      last.page < last.pageCount ? last.page + 1 : undefined,
    enabled: userId !== null,
  });
}

/** A thread and everything in it, or null when it's gone or not theirs. */
export function useThread(threadId: string) {
  const { client, userId } = useMemoriesService();
  const signingWindow = useSigningWindow();
  return useQuery({
    queryKey: [...threadKeys.thread(threadId), signingWindow],
    queryFn: async () => {
      try {
        return expect(await client.threads.get({ params: { threadId } }), 200);
      } catch (error) {
        if (error instanceof ServiceRequestError && error.status === 404) {
          return null;
        }
        throw error;
      }
    },
    enabled: userId !== null,
    // Stays up while its media is signed again, so nothing being edited there is lost.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[4] === threadId ? previous : undefined,
  });
}

export function useCreateThread() {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: ThreadFields & { items?: ThreadItemToAdd[] }) =>
      expect(await client.threads.create({ body }), 201),
    onSuccess: () => refresh(queryClient),
  });
}

export function useUpdateThread(threadId: string) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (body: ThreadFields) =>
      expect(await client.threads.update({ params: { threadId }, body }), 200),
    onSuccess: (thread) => show(queryClient, thread),
  });
}

/** Deletes a thread, and none of its items. */
export function useDeleteThread(threadId: string) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      expect(await client.threads.delete({ params: { threadId } }), 204);
    },
    onSuccess: () => refresh(queryClient),
  });
}

/** Adds items to the end of a thread. Ones it has already stay where they are. */
export function useAddThreadItems() {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      threadId,
      items,
    }: {
      threadId: string;
      items: ThreadItemToAdd[];
    }) =>
      expect(
        await client.threads.addItems({
          params: { threadId },
          body: { items },
        }),
        200,
      ),
    onSuccess: () => refresh(queryClient),
  });
}

/** Takes `removed` out of a thread, then puts the rest in order. */
export function useArrangeThread(threadId: string) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({
      arrangement,
      removed,
    }: {
      arrangement: ThreadArrangement;
      removed: string[];
    }) => {
      if (removed.length > 0) {
        expect(
          await client.threads.removeItems({
            params: { threadId },
            body: { itemIds: removed },
          }),
          200,
        );
      }
      return expect(
        await client.threads.arrangeItems({
          params: { threadId },
          body: arrangement,
        }),
        200,
      );
    },
    onSuccess: (thread) => show(queryClient, thread),
    // Some may be out of it all the same.
    onError: () => refresh(queryClient),
  });
}

/** Shows a thread as the service just answered it, then refetches what it changes. */
function show(queryClient: QueryClient, thread: Thread): void {
  queryClient.setQueriesData(
    { queryKey: threadKeys.thread(thread.id) },
    thread,
  );
  refresh(queryClient);
}

/** The threads, and the library too: what's in no album or thread, and each item's threads. */
function refresh(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: albumKeys.library() });
}

const MESSAGES: Partial<Record<string, string>> = {
  not_uploader: 'A thread only takes what you uploaded.',
  not_found: 'This thread is gone.',
  unauthenticated: "You're signed out.",
};

/** What went wrong with a thread, to show. */
export function describeThreadError(error: unknown): string {
  if (error instanceof ServiceRequestError) {
    const message = error.code && MESSAGES[error.code];
    if (message) return message;
  }
  return 'Something went wrong. Try again?';
}
