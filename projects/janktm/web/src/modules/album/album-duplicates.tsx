'use client';

import { useMutation, usePaginatedQuery, useQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { ArrowLeftIcon, CopyIcon, PlayIcon } from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import {
  Button,
  buttonVariants,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
  Skeleton,
  Spinner,
} from '@libs/web-ui';
import { api, type Id } from '@platform/convex-contracts';

import { MonitorMark } from '../brand/logo';

import {
  displayTitle,
  formatBytes,
  formatCount,
  formatDuration,
} from './format';
import { LoadMoreSentinel } from './load-more-sentinel';
import { useSigningWindow } from './use-signing-window';

type Duplicate = FunctionReturnType<
  typeof api.album.duplicates.list
>['page'][number];

const PAGE_SIZE = 50;
/** Matches `remove`'s and `keep`'s limit in convex/album/duplicates.ts. */
const BATCH = 100;

const day = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

/** Where an album's duplicates are reviewed: a view of the album page (see its page.tsx). */
export function duplicatesHref(slug: string): string {
  return `/album/${slug}?view=duplicates`;
}

/**
 * An album's duplicates: uploads that were byte for byte a file it already had. They stay out of
 * the album until someone removes them (deleted for good) or keeps them (added as items of their
 * own).
 */
export function AlbumDuplicates({ slug }: { slug: string }) {
  const signingWindow = useSigningWindow();
  const album = useQuery(api.album.albums.get, { slug, signingWindow });
  const { results, status, loadMore } = usePaginatedQuery(
    api.album.duplicates.list,
    album ? { albumId: album.id, signingWindow } : 'skip',
    { initialNumItems: PAGE_SIZE },
  );
  const removeMutation = useMutation(api.album.duplicates.remove);
  const keepMutation = useMutation(api.album.duplicates.keep);
  /** Items with a remove or keep going. */
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);
  const [confirmingAll, setConfirmingAll] = useState(false);

  const resolve = async (
    action: 'remove' | 'keep',
    ids: Id<'albumItems'>[],
  ) => {
    setError(null);
    setBusy((previous) => new Set([...previous, ...ids]));
    try {
      const mutation = action === 'remove' ? removeMutation : keepMutation;
      for (let i = 0; i < ids.length; i += BATCH) {
        await mutation({ itemIds: ids.slice(i, i + BATCH) });
      }
    } catch {
      setError(describeError(action));
    } finally {
      setBusy((previous) => {
        const next = new Set(previous);
        for (const id of ids) next.delete(id);
        return next;
      });
    }
  };

  if (album === undefined) {
    return (
      <div className="flex justify-center py-24">
        <Spinner className="size-6 text-muted-foreground" />
      </div>
    );
  }
  if (album === null) {
    return (
      <div className="flex flex-col items-center gap-4 py-24 text-center">
        <MonitorMark className="h-12 w-auto text-muted-foreground" />
        <p className="text-muted-foreground">There&apos;s no album here.</p>
        <Link
          href="/album"
          className="text-primary underline-offset-4 hover:underline"
        >
          All albums
        </Link>
      </div>
    );
  }

  const title = displayTitle(album.title);
  const waiting = results.filter((item) => !busy.has(item.id));
  // Only what's loaded can be removed at once; more may come as those go.
  const allLoaded = status === 'Exhausted';

  return (
    <>
      <header className="mb-6">
        <Link
          href={`/album/${slug}`}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-primary"
        >
          <ArrowLeftIcon className="size-4" />
          {title}
        </Link>
        <div className="mt-2 flex items-start justify-between gap-4">
          <h1 className="font-display text-3xl font-semibold text-balance sm:text-4xl">
            Duplicates
          </h1>
          {waiting.length > 1 && (
            <Button
              variant="destructive"
              className="mt-0.5 sm:mt-1.5"
              onClick={() => setConfirmingAll(true)}
            >
              {allLoaded ? 'Remove all' : `Remove these ${waiting.length}`}
            </Button>
          )}
        </div>
        <p className="mt-1 max-w-prose text-muted-foreground">
          These were uploaded again, and each is exactly the same file as one
          already in the album, so they&apos;re hidden. Remove a copy to delete
          it, or keep it to add it to the album too.
        </p>
      </header>

      {error && (
        <p role="alert" className="mb-4 text-sm text-destructive">
          {error}
        </p>
      )}

      {status === 'Exhausted' && results.length === 0 && (
        <Empty className="py-24">
          <EmptyHeader>
            <EmptyMedia>
              <MonitorMark className="h-12 w-auto text-muted-foreground" />
            </EmptyMedia>
            <EmptyTitle className="font-display text-xl font-semibold">
              No duplicates
            </EmptyTitle>
            <EmptyDescription className="text-base">
              Every file in this album is one of a kind.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Link
              href={`/album/${slug}`}
              className={buttonVariants({ variant: 'link' })}
            >
              Back to the album
            </Link>
          </EmptyContent>
        </Empty>
      )}

      <ul className="divide-y divide-border/60">
        {results.map((item) => (
          <li key={item.id}>
            <DuplicateRow
              item={item}
              slug={slug}
              busy={busy.has(item.id)}
              onRemove={() => void resolve('remove', [item.id])}
              onKeep={() => void resolve('keep', [item.id])}
            />
          </li>
        ))}
        {status === 'LoadingFirstPage' &&
          Array.from({ length: 6 }, (_, i) => (
            <li key={i} aria-hidden className="flex items-center gap-4 py-3">
              <Skeleton className="size-16 shrink-0 bg-card" />
              <Skeleton className="h-4 w-48 bg-card" />
            </li>
          ))}
      </ul>

      <LoadMoreSentinel
        active={status === 'CanLoadMore'}
        onVisible={() => loadMore(PAGE_SIZE)}
      />
      {status === 'LoadingMore' && (
        <div className="flex justify-center py-8">
          <Spinner className="size-5 text-muted-foreground" />
        </div>
      )}

      <Dialog open={confirmingAll} onOpenChange={setConfirmingAll}>
        <DialogContent showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>
              Remove {formatCount(waiting.length, 'duplicate')}?
            </DialogTitle>
            <DialogDescription>
              They&apos;re deleted for good. The files they&apos;re copies of
              stay in {title}.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmingAll(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setConfirmingAll(false);
                void resolve(
                  'remove',
                  waiting.map((item) => item.id),
                );
              }}
            >
              Remove {formatCount(waiting.length, 'duplicate')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function DuplicateRow({
  item,
  slug,
  busy,
  onRemove,
  onKeep,
}: {
  item: Duplicate;
  slug: string;
  busy: boolean;
  onRemove: () => void;
  onKeep: () => void;
}) {
  const { of } = item;
  const thumbnail = (
    <div className="relative size-16 shrink-0 overflow-hidden rounded-md bg-card">
      {of?.thumb ? (
        <img
          src={of.thumb.url}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
        />
      ) : (
        <CopyIcon className="absolute inset-0 m-auto size-5 text-muted-foreground" />
      )}
      {item.kind === 'video' && (
        <span className="absolute right-1 bottom-1 flex items-center gap-0.5 rounded bg-background/75 px-1 text-[0.65rem] font-semibold tabular-nums backdrop-blur-sm">
          <PlayIcon className="size-2.5 fill-current" />
          {of?.durationMs != null && formatDuration(of.durationMs)}
        </span>
      )}
    </div>
  );

  return (
    <div className="flex items-center gap-4 py-3">
      {of?.ready ? (
        <Link
          href={`/album/${slug}/${of.id}`}
          scroll={false}
          aria-label={`Open ${of.name}`}
          className="rounded-md outline-none focus-visible:ring-3 focus-visible:ring-primary"
        >
          {thumbnail}
        </Link>
      ) : (
        thumbnail
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{item.name}</p>
        <p className="truncate text-sm text-muted-foreground">
          {formatBytes(item.sizeBytes)} · uploaded {day.format(item.addedAt)}
        </p>
        <p className="truncate text-sm text-muted-foreground">
          {of
            ? `Same file as ${of.name}, added ${day.format(of.addedAt)}`
            : 'Same file as one that’s gone'}
        </p>
      </div>
      <div className="flex shrink-0 flex-col gap-1.5 sm:flex-row">
        {busy ? (
          <Spinner className="size-5 text-muted-foreground" />
        ) : (
          <>
            <Button variant="outline" size="sm" onClick={onKeep}>
              Keep
            </Button>
            <Button variant="destructive" size="sm" onClick={onRemove}>
              Remove
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

function describeError(action: 'remove' | 'keep'): string {
  return action === 'remove'
    ? "Couldn't remove them. Try again."
    : "Couldn't keep them. Try again.";
}
