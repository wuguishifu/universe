'use client';

import { ArrowLeftIcon, ListOrderedIcon, PlayIcon } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { formatDay } from '@libs/photos-library-client';
import { ItemTile, UploadButton } from '@libs/photos-library-web';
import {
  Button,
  buttonVariants,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
  Skeleton,
} from '@libs/web-ui';
import {
  describeThreadCounts,
  threadTitle,
  threadUploadPurpose,
  useThread,
} from '@projects/memories-client';
import type {
  ItemMedia,
  Thread,
  ThreadItemRole,
} from '@projects/memories-contracts';

import { ArrangeThread } from './arrange-thread';
import { DeleteThreadButton } from './delete-thread-button';
import { EditThreadButton } from './edit-thread-button';
import { threadItemHref, THREADS_PATH } from './paths';

/** A thread: its screenshots one after another, to read like the chat, and what was around it beside. */
export function ThreadView({ threadId }: { threadId: string }) {
  const router = useRouter();
  const { data: thread, error } = useThread(threadId);
  const [arranging, setArranging] = useState(false);
  const [deleted, setDeleted] = useState(false);
  // threads/error.tsx offers to try again.
  if (error) throw error;
  if (thread === undefined || deleted) return <ThreadSkeleton />;
  if (thread === null) return <NoSuchThread />;

  const isEmpty = thread.screenshots.length + thread.context.length === 0;
  return (
    <>
      <header className="mb-8">
        <Link
          href={THREADS_PATH}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeftIcon className="size-4" /> All threads
        </Link>
        <div className="mt-3 flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <h1 className="flex-1 basis-64 font-display text-3xl font-semibold tracking-tight text-balance wrap-anywhere">
            {threadTitle(thread)}
          </h1>
          {!arranging && (
            <div className="flex shrink-0 flex-wrap gap-2">
              <EditThreadButton thread={thread} />
              {!isEmpty && (
                <Button
                  variant="outline"
                  size="lg"
                  onClick={() => setArranging(true)}
                >
                  <ListOrderedIcon data-icon="inline-start" />
                  <span className="max-sm:sr-only">Arrange</span>
                </Button>
              )}
              <DeleteThreadButton
                thread={thread}
                onDeleted={() => {
                  setDeleted(true);
                  router.push(THREADS_PATH);
                }}
              />
            </div>
          )}
        </div>
        <p className="mt-2 text-muted-foreground">
          {[
            formatDay(thread.date),
            // Already what it's called, without a title.
            thread.title !== null && thread.people.join(', '),
            describeThreadCounts({
              screenshotCount: thread.screenshots.length,
              contextCount: thread.context.length,
            }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {thread.note && (
          <p className="mt-4 max-w-prose whitespace-pre-wrap wrap-anywhere">
            {thread.note}
          </p>
        )}
      </header>

      {arranging ? (
        <ArrangeThread thread={thread} onDone={() => setArranging(false)} />
      ) : (
        <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[minmax(0,28rem)_minmax(0,1fr)] lg:gap-12">
          <section aria-label="Screenshots" className="grid gap-4">
            {thread.screenshots.length > 0 ? (
              <ol className="grid gap-1.5">
                {thread.screenshots.map((item) => (
                  <li key={item.id}>
                    <Screenshot threadId={thread.id} item={item} />
                  </li>
                ))}
              </ol>
            ) : (
              <Empty className="border border-dashed py-12">
                <EmptyHeader>
                  <EmptyTitle>No screenshots yet</EmptyTitle>
                  <EmptyDescription>
                    Upload them here, or select some in your library and choose
                    Add to thread.
                  </EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
            <UploadTo thread={thread} role="screenshot">
              Upload screenshots
            </UploadTo>
          </section>

          <section aria-labelledby="context" className="grid gap-4">
            <div>
              <h2 id="context" className="font-display text-lg font-semibold">
                Context
              </h2>
              <p className="text-sm text-muted-foreground">
                Photos and videos from around the chat.
              </p>
            </div>
            {thread.context.length > 0 && (
              <ul className="grid grid-cols-3 gap-1 xl:grid-cols-4">
                {thread.context.map((item) => (
                  <li key={item.id}>
                    <ItemTile
                      item={item}
                      href={threadItemHref(thread.id, item.id)}
                    />
                  </li>
                ))}
              </ul>
            )}
            <UploadTo thread={thread} role="context">
              Upload context
            </UploadTo>
          </section>
        </div>
      )}
    </>
  );
}

function UploadTo({
  thread,
  role,
  children,
}: {
  thread: Thread;
  role: ThreadItemRole;
  children: string;
}) {
  return (
    <UploadButton
      album={null}
      purpose={threadUploadPurpose(thread.id, role, threadTitle(thread))}
      variant="outline"
      className="justify-self-start"
    >
      {children}
    </UploadButton>
  );
}

/** A screenshot at reading width, in its own shape. Opens full screen. */
function Screenshot({ threadId, item }: { threadId: string; item: ItemMedia }) {
  const image = item.display ?? item.thumb;
  const { width, height } = item;
  return (
    <Link
      href={threadItemHref(threadId, item.id)}
      scroll={false}
      className="relative block overflow-hidden rounded-lg bg-card ring-1 ring-border outline-none focus-visible:ring-3 focus-visible:ring-primary"
      // Its place is kept while it loads, so the ones under it don't jump.
      style={
        width && height ? { aspectRatio: `${width} / ${height}` } : undefined
      }
    >
      {image && (
        <img
          src={image.url}
          alt={item.name}
          loading="lazy"
          decoding="async"
          className="w-full"
        />
      )}
      {item.kind === 'video' && (
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="rounded-full bg-background/85 p-4">
            <PlayIcon className="size-6 fill-current" />
          </span>
        </span>
      )}
    </Link>
  );
}

function NoSuchThread() {
  return (
    <Empty className="py-24">
      <EmptyHeader>
        <EmptyTitle className="font-display text-xl font-semibold">
          This thread isn&apos;t available
        </EmptyTitle>
      </EmptyHeader>
      <EmptyContent>
        <Link
          href={THREADS_PATH}
          className={buttonVariants({ variant: 'link' })}
        >
          See your threads
        </Link>
      </EmptyContent>
    </Empty>
  );
}

function ThreadSkeleton() {
  return (
    <div aria-hidden>
      <Skeleton className="h-5 w-24 bg-card" />
      <Skeleton className="mt-4 h-9 w-2/3 max-w-sm bg-card" />
      <Skeleton className="mt-3 h-5 w-1/2 max-w-xs bg-card" />
      <Skeleton className="mt-8 aspect-9/16 w-full max-w-md bg-card" />
    </div>
  );
}
