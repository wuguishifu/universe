'use client';

import { cn } from 'cn';
import {
  ImagesIcon,
  MessagesSquareIcon,
  PlayIcon,
  PlusIcon,
} from 'lucide-react';
import Link from 'next/link';
import { useState } from 'react';

import { formatDay } from '@libs/photos-library-client';
import {
  Button,
  buttonVariants,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  ItemGroup,
  Spinner,
} from '@libs/web-ui';
import {
  describeInThread,
  describeThreadCounts,
  describeThreadError,
  describeThreadItems,
  guessThreadRoles,
  type ThreadFields,
  threadTitle,
  useAddThreadItems,
  useCreateThread,
  useThreadsInfinite,
} from '@projects/memories-client';
import type {
  AlbumItemSummary,
  ThreadItemRole,
  ThreadSummary,
} from '@projects/memories-contracts';

import { PickRow } from '../items/pick-row';
import { useChangedCount } from '../items/use-changed-count';

import { threadHref } from './paths';
import { ThreadForm } from './thread-form';

/** Puts the selected items in a thread, new or not. They stay in any albums they're in. */
export function AddToThreadButton({
  items,
  onAdded,
}: {
  items: AlbumItemSummary[];
  /**
   * Once the dialog closes after they're added, with how many are in the thread now. That counts any it
   * had already: they aren't in a list of what's in no thread either.
   */
  onAdded: (count: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const changed = useChangedCount(onAdded);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        setOpen(next);
        if (next) changed.start();
        else if (changed.any()) changed.finish();
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <MessagesSquareIcon data-icon="inline-start" />
          <span className="max-lg:sr-only">Add to thread</span>
        </Button>
      </DialogTrigger>
      <DialogContent
        showCloseButton={!busy}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      >
        {/* Mounted only while open, so it starts over each time. */}
        <AddToThread
          selected={items}
          busy={busy}
          setBusy={setBusy}
          onAdded={changed.add}
        />
      </DialogContent>
    </Dialog>
  );
}

type Step =
  | { name: 'pick' }
  /** A thread's picked: are they its screenshots, or context? */
  | { name: 'role'; thread: ThreadSummary }
  | { name: 'new' }
  | { name: 'done'; threadId: string; title: string; note: string | null };

function AddToThread({
  selected,
  busy,
  setBusy,
  onAdded,
}: {
  selected: AlbumItemSummary[];
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onAdded: (count: number) => void;
}) {
  const { items, title, body } = describeThreadItems(selected);
  const [step, setStep] = useState<Step>({ name: 'pick' });
  const [roles, setRoles] = useState(() => guessThreadRoles(items));
  const create = useCreateThread();
  const add = useAddThreadItems();

  const goTo = (next: Step) => {
    create.reset();
    add.reset();
    setStep(next);
  };

  /** Keeps the dialog open while it goes. If it fails, the step says why. */
  const run = async (change: () => Promise<Step>) => {
    setBusy(true);
    try {
      setStep(await change());
      onAdded(items.length);
    } catch {
      // Said by the step.
    } finally {
      setBusy(false);
    }
  };

  const addTo = (thread: ThreadSummary, role: ThreadItemRole) =>
    run(async () => {
      const { added } = await add.mutateAsync({
        threadId: thread.id,
        items: items.map((item) => ({ itemId: item.id, role })),
      });
      return {
        name: 'done',
        threadId: thread.id,
        title: added > 0 ? `Added to ${threadTitle(thread)}` : 'Already there',
        note: describeInThread(added, items.length),
      };
    });

  const make = (fields: ThreadFields) =>
    run(async () => {
      const thread = await create.mutateAsync({
        ...fields,
        items: items.map((item) => ({
          itemId: item.id,
          role: roles.get(item.id) ?? 'context',
        })),
      });
      return {
        name: 'done',
        threadId: thread.id,
        title: `Made ${threadTitle(thread)}`,
        note: null,
      };
    });

  switch (step.name) {
    case 'pick':
      return (
        <>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{body}</DialogDescription>
          </DialogHeader>
          {items.length > 0 ? (
            <ThreadPicker
              onPick={(thread) => goTo({ name: 'role', thread })}
              onNew={() => goTo({ name: 'new' })}
            />
          ) : (
            <DialogFooter>
              <DialogClose asChild>
                <Button>OK</Button>
              </DialogClose>
            </DialogFooter>
          )}
        </>
      );

    case 'role': {
      const { thread } = step;
      const adding = add.isPending ? add.variables.items[0]?.role : undefined;
      return (
        <>
          <DialogHeader>
            <DialogTitle className="wrap-anywhere">
              Add to {threadTitle(thread)}
            </DialogTitle>
            <DialogDescription>
              They go after what&apos;s there, oldest first.
            </DialogDescription>
          </DialogHeader>
          <ItemGroup className="-mx-2 w-auto gap-0 px-2">
            <PickRow
              icon={<MessagesSquareIcon />}
              title="Add as screenshots"
              description="Part of the chat, read in order."
              busy={adding === 'screenshot'}
              disabled={busy}
              onPick={() => void addTo(thread, 'screenshot')}
            />
            <PickRow
              icon={<ImagesIcon />}
              title="Add as context"
              description="Photos and videos from around it."
              busy={adding === 'context'}
              disabled={busy}
              onPick={() => void addTo(thread, 'context')}
            />
          </ItemGroup>
          {add.error && (
            <p role="alert" className="text-sm font-medium text-destructive">
              {describeThreadError(add.error)}
            </p>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => goTo({ name: 'pick' })}
            >
              Back
            </Button>
          </DialogFooter>
        </>
      );
    }

    case 'new':
      return (
        <ThreadForm
          title="New thread"
          description="What you selected goes in it. Only you can see it."
          submitLabel="Create thread"
          busyLabel="Creating…"
          busy={busy}
          error={create.error}
          onSubmit={(fields) => void make(fields)}
          onCancel={() => goTo({ name: 'pick' })}
          cancelLabel="Back"
        >
          <RolePicker
            items={items}
            roles={roles}
            disabled={busy}
            onSwitch={(itemId) =>
              setRoles(
                new Map(roles).set(
                  itemId,
                  roles.get(itemId) === 'screenshot' ? 'context' : 'screenshot',
                ),
              )
            }
          />
        </ThreadForm>
      );

    case 'done':
      return (
        <>
          <DialogHeader>
            <DialogTitle className="wrap-anywhere">{step.title}</DialogTitle>
            <DialogDescription>
              {step.note ?? "It's in your threads."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Link
              href={threadHref(step.threadId)}
              className={buttonVariants({ variant: 'outline' })}
            >
              Open thread
            </Link>
            <DialogClose asChild>
              <Button autoFocus>Done</Button>
            </DialogClose>
          </DialogFooter>
        </>
      );
  }
}

/** The user's threads, newest first, or a new one. */
function ThreadPicker({
  onPick,
  onNew,
}: {
  onPick: (thread: ThreadSummary) => void;
  onNew: () => void;
}) {
  const threads = useThreadsInfinite();
  return (
    <ItemGroup className="-mx-2 w-auto max-h-[min(24rem,50dvh)] min-w-0 gap-0 overflow-y-auto px-2 py-1">
      <PickRow
        icon={<PlusIcon />}
        title="New thread"
        disabled={false}
        onPick={onNew}
      />
      {threads.data?.pages
        .flatMap((page) => page.threads)
        .map((thread) => (
          <PickRow
            key={thread.id}
            image={thread.covers[0]?.url}
            icon={<MessagesSquareIcon />}
            title={threadTitle(thread)}
            description={`${formatDay(thread.date)} · ${describeThreadCounts(thread)}`}
            disabled={false}
            onPick={() => onPick(thread)}
          />
        ))}
      {threads.error ? (
        <p role="alert" className="py-2 text-sm font-medium text-destructive">
          Couldn&apos;t load your threads.{' '}
          <Button
            variant="link"
            className="h-auto p-0"
            onClick={() => void threads.refetch()}
          >
            Try again
          </Button>
        </p>
      ) : threads.isPending ? (
        <Spinner className="mx-auto my-6 size-5 text-muted-foreground" />
      ) : (
        threads.hasNextPage && (
          <Button
            variant="ghost"
            disabled={threads.isFetchingNextPage}
            onClick={() => void threads.fetchNextPage()}
          >
            {threads.isFetchingNextPage ? 'Loading…' : 'Show older'}
          </Button>
        )
      )}
    </ItemGroup>
  );
}

/** The items in the order they'll go in, each switching between the chat and its context. */
function RolePicker({
  items,
  roles,
  disabled,
  onSwitch,
}: {
  items: AlbumItemSummary[];
  roles: ReadonlyMap<string, ThreadItemRole>;
  disabled: boolean;
  onSwitch: (itemId: string) => void;
}) {
  const numbers = new Map(
    items
      .filter((item) => roles.get(item.id) === 'screenshot')
      .map((item, i) => [item.id, i + 1]),
  );
  return (
    <div className="grid gap-2">
      <p className="text-sm text-muted-foreground">
        Numbered ones are the chat, oldest first. The rest are context. Click
        one to switch it.
      </p>
      <ul className="-mx-1 grid max-h-64 grid-cols-4 gap-2 overflow-y-auto p-1 sm:grid-cols-5">
        {items.map((item) => {
          const number = numbers.get(item.id);
          return (
            <li key={item.id}>
              <button
                type="button"
                aria-pressed={number !== undefined}
                aria-label={`${item.name}: ${number === undefined ? 'context' : `screenshot ${number}`}`}
                disabled={disabled}
                onClick={() => onSwitch(item.id)}
                className={cn(
                  'relative block aspect-3/4 w-full cursor-pointer overflow-hidden rounded-md bg-muted outline-none focus-visible:ring-3 focus-visible:ring-ring/50',
                  number !== undefined && 'ring-2 ring-primary',
                )}
              >
                {item.thumb && (
                  <img
                    src={item.thumb.url}
                    alt=""
                    loading="lazy"
                    className={cn(
                      'size-full object-cover object-top',
                      number === undefined && 'opacity-60',
                    )}
                  />
                )}
                {item.kind === 'video' && (
                  <PlayIcon className="absolute top-1.5 right-1.5 size-4 fill-current drop-shadow" />
                )}
                <span
                  className={cn(
                    'absolute bottom-1 left-1 rounded-sm px-1.5 py-0.5 text-xs font-semibold tabular-nums',
                    number === undefined
                      ? 'bg-background/85'
                      : 'bg-primary text-primary-foreground',
                  )}
                >
                  {number ?? 'Context'}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
