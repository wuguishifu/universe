'use client';

import { cn } from 'cn';
import { MessagesSquareIcon } from 'lucide-react';
import Link from 'next/link';

import { formatDay, formatMonth } from '@libs/photos-library-client';
import { NoSuchPage, PageLinks } from '@libs/photos-library-web';
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Skeleton,
} from '@libs/web-ui';
import {
  byMonth,
  describeThreadCounts,
  threadTitle,
  useThreads,
} from '@projects/memories-client';
import type { ThreadSummary } from '@projects/memories-contracts';

import { threadHref, threadsHref } from './paths';

/** A page of the user's threads, newest first, by month. */
export function ThreadList({ page }: { page: number }) {
  const { data: result, error, isPlaceholderData } = useThreads(page);
  // threads/error.tsx offers to try again.
  if (error) throw error;
  if (!result) return <ThreadListSkeleton />;
  if (result.total === 0) return <NoThreads />;
  if (page > result.pageCount) {
    return (
      <NoSuchPage page={page} lastPageHref={threadsHref(result.pageCount)} />
    );
  }
  return (
    <>
      <div
        className={cn(
          'space-y-8 transition-opacity',
          isPlaceholderData && 'opacity-60',
        )}
      >
        {byMonth(result.threads, (thread) => thread.date).map((month) => (
          <section key={month.key} aria-labelledby={`month-${month.key}`}>
            <h2
              id={`month-${month.key}`}
              className="mb-3 font-display text-lg font-semibold"
            >
              {formatMonth(month.date)}
            </h2>
            <ul className="grid gap-3">
              {month.items.map((thread) => (
                <li key={thread.id}>
                  <ThreadCard thread={thread} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      {result.pageCount > 1 && (
        <PageLinks
          page={page}
          pageCount={result.pageCount}
          hrefFor={threadsHref}
        />
      )}
    </>
  );
}

function ThreadCard({ thread }: { thread: ThreadSummary }) {
  const [first, ...others] = thread.covers;
  return (
    <Link
      href={threadHref(thread.id)}
      className="flex gap-4 rounded-xl border bg-card p-3 transition-colors outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <Cover url={first?.url} />
      <div className="min-w-0 flex-1 py-0.5">
        <h3 className="truncate font-display text-lg leading-snug font-semibold">
          {threadTitle(thread)}
        </h3>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {[
            formatDay(thread.date),
            // Already what it's called, without a title.
            thread.title !== null && thread.people.join(', '),
            describeThreadCounts(thread),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {thread.note && (
          <p className="mt-1.5 line-clamp-2 text-sm">{thread.note}</p>
        )}
      </div>
      {others.length > 0 && (
        <div className="hidden shrink-0 gap-1.5 md:flex">
          {others.map((cover) => (
            <Cover key={cover.url} url={cover.url} />
          ))}
        </div>
      )}
    </Link>
  );
}

/** The top of a screenshot, which is mostly taller than it's wide. */
function Cover({ url }: { url: string | undefined }) {
  return (
    <div className="flex h-24 w-16 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted">
      {url ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover object-top"
        />
      ) : (
        <MessagesSquareIcon className="size-6 text-muted-foreground" />
      )}
    </div>
  );
}

function NoThreads() {
  return (
    <Empty className="py-24">
      <EmptyHeader>
        <EmptyMedia>
          <MessagesSquareIcon className="size-12 text-muted-foreground" />
        </EmptyMedia>
        <EmptyTitle className="font-display text-xl font-semibold">
          No threads yet
        </EmptyTitle>
        <EmptyDescription className="text-base">
          A thread keeps the screenshots of a chat together, in order. Select
          some in your library or an album and choose Add to thread, or start a
          new one here. Only you can see your threads.
        </EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

function ThreadListSkeleton() {
  return (
    <div aria-hidden className="grid gap-3">
      {Array.from({ length: 5 }, (_, i) => (
        <Skeleton key={i} className="h-31 rounded-xl bg-card" />
      ))}
    </div>
  );
}
