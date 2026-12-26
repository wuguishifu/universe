'use client';

import { ORPCError } from '@orpc/client';
import {
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';

import { albumKeys, useSigningWindow } from '@libs/photos-library-client';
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
    queryFn: () => client.threads.list({ query: { page } }),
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
    queryFn: ({ pageParam }) =>
      client.threads.list({ query: { page: pageParam } }),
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
        return await client.threads.get({ params: { threadId } });
      } catch (error) {
        if (error instanceof ORPCError && error.status === 404) {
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
    mutationFn: (body: ThreadFields & { items?: ThreadItemToAdd[] }) =>
      client.threads.create({ body }),
    onSuccess: () => refresh(queryClient),
  });
}

export function useUpdateThread(threadId: string) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: ThreadFields) =>
      client.threads.update({ params: { threadId }, body }),
    onSuccess: (thread) => show(queryClient, thread),
  });
}

/** Deletes a thread, and none of its items. */
export function useDeleteThread(threadId: string) {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await client.threads.delete({ params: { threadId } });
    },
    onSuccess: () => refresh(queryClient),
  });
}

/** Adds items to the end of a thread. Ones it has already stay where they are. */
export function useAddThreadItems() {
  const { client } = useMemoriesService();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      threadId,
      items,
    }: {
      threadId: string;
      items: ThreadItemToAdd[];
    }) =>
      client.threads.addItems({
        params: { threadId },
        body: { items },
      }),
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
        await client.threads.removeItems({
          params: { threadId },
          body: { itemIds: removed },
        });
      }
      return await client.threads.arrangeItems({
        params: { threadId },
        body: arrangement,
      });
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
  UNAUTHORIZED: "You're signed out.",
};

/** What went wrong with a thread, to show. */
export function describeThreadError(error: unknown): string {
  if (error instanceof ORPCError) {
    const message = MESSAGES[error.code];
    if (message) return message;
  }
  return 'Something went wrong. Try again?';
}
