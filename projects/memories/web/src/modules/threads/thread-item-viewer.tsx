'use client';

import { ItemLightbox } from '@libs/photos-library-web';
import { useThread } from '@projects/memories-client';
import type { AlbumItem, Thread } from '@projects/memories-contracts';

import { threadHref, threadItemHref } from './paths';

/** One of a thread's items, full screen. Its screenshots come first, then its context. */
export function ThreadItemViewer({
  threadId,
  itemId,
  mode,
}: {
  threadId: string;
  itemId: string;
  mode: 'modal' | 'page';
}) {
  const { data: thread, error } = useThread(threadId);
  // threads/error.tsx offers to try again.
  if (error) throw error;
  return (
    <ItemLightbox
      item={thread && itemIn(thread, itemId)}
      mode={mode}
      back={{ href: threadHref(threadId), label: 'Back to the thread' }}
      hrefFor={(id) => threadItemHref(threadId, id)}
    />
  );
}

function itemIn(
  { screenshots, context }: Thread,
  itemId: string,
): AlbumItem | null {
  const items = [...screenshots, ...context];
  const i = items.findIndex((item) => item.id === itemId);
  const item = items[i];
  if (!item) return null;
  return {
    ...item,
    prev: items[i - 1] ?? null,
    next: items[i + 1] ?? null,
    page: 1,
  };
}
