'use client';

import { cn } from 'cn';
import { MessagesSquareIcon, PlayIcon } from 'lucide-react';
import Link from 'next/link';
import { useId, useState } from 'react';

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
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@libs/web-ui';
import {
  describeThreadError,
  describeThreadItems,
  guessThreadRoles,
  parsePeople,
  threadTitle,
  useAddThreadItems,
  useCreateThread,
  useThreads,
} from '@projects/memories-client';
import {
  type AlbumItemSummary,
  MAX_THREAD_TITLE_LENGTH,
  type ThreadItemRole,
} from '@projects/memories-contracts';

import { useChangedCount } from '../items/use-changed-count';

import { threadHref } from './paths';
import { Field, PeopleField } from './thread-form';

/** Puts the selected items in a thread, new or not. They stay in any albums they're in. */
export function MakeThreadButton({
  items,
  onMade,
}: {
  items: AlbumItemSummary[];
  /** Once the dialog closes after it's made, with how many items it took. */
  onMade: (count: number) => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const changed = useChangedCount(onMade);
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
          <span className="max-lg:sr-only">Make thread</span>
        </Button>
      </DialogTrigger>
      <DialogContent
        showCloseButton={!busy}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto"
      >
        {/* Mounted only while open, so it starts over each time. */}
        <MakeThread
          selected={items}
          setBusy={setBusy}
          onMade={(count) => changed.add(count)}
        />
      </DialogContent>
    </Dialog>
  );
}

function MakeThread({
  selected,
  setBusy,
  onMade,
}: {
  selected: AlbumItemSummary[];
  setBusy: (busy: boolean) => void;
  onMade: (count: number) => void;
}) {
  const id = useId();
  const plan = describeThreadItems(selected);
  const [roles, setRoles] = useState(() => guessThreadRoles(plan.items));
  const [title, setTitle] = useState('');
  const [people, setPeople] = useState('');
  const [tab, setTab] = useState('new');
  const [threadId, setThreadId] = useState('');
  const [made, setMade] = useState<{ id: string; title: string } | null>(null);

  // The latest ones, which is as many as a list to pick from is good for.
  const threads = useThreads(1).data?.threads ?? [];
  const create = useCreateThread();
  const add = useAddThreadItems();
  const busy = create.isPending || add.isPending;
  const error = tab === 'new' ? create.error : add.error;

  const submit = async () => {
    const items = plan.items.map((item) => ({
      itemId: item.id,
      role: roles.get(item.id) ?? 'context',
    }));
    setBusy(true);
    try {
      if (tab === 'new') {
        const thread = await create.mutateAsync({
          title: title.trim() || null,
          people: parsePeople(people),
          items,
        });
        setMade({ id: thread.id, title: threadTitle(thread) });
      } else {
        const thread = threads.find((other) => other.id === threadId);
        if (!thread) return;
        await add.mutateAsync({ threadId, items });
        setMade({ id: thread.id, title: threadTitle(thread) });
      }
      onMade(items.length);
    } catch {
      // Said below.
    } finally {
      setBusy(false);
    }
  };

  if (made) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>
            {tab === 'new' ? 'Thread made' : 'Added to the thread'}
          </DialogTitle>
          <DialogDescription>
            {made.title} is in your threads.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Link
            href={threadHref(made.id)}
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

  const header = (
    <DialogHeader>
      <DialogTitle>{plan.title}</DialogTitle>
      <DialogDescription>{plan.body}</DialogDescription>
    </DialogHeader>
  );
  if (plan.items.length === 0) {
    return (
      <>
        {header}
        <DialogFooter>
          <DialogClose asChild>
            <Button>OK</Button>
          </DialogClose>
        </DialogFooter>
      </>
    );
  }

  return (
    <form
      className="grid min-w-0 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy) void submit();
      }}
    >
      {header}
      <Tabs value={tab} onValueChange={setTab} className="gap-4">
        {threads.length > 0 && (
          <TabsList className="w-full">
            <TabsTrigger value="new" disabled={busy}>
              New thread
            </TabsTrigger>
            <TabsTrigger value="existing" disabled={busy}>
              One you have
            </TabsTrigger>
          </TabsList>
        )}
        <TabsContent value="new" className="grid gap-4">
          <Field id={`${id}-title`} label="Title">
            <Input
              id={`${id}-title`}
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="Locked out again"
              maxLength={MAX_THREAD_TITLE_LENGTH}
              autoComplete="off"
              autoFocus
            />
          </Field>
          <PeopleField
            id={`${id}-people`}
            value={people}
            onChange={setPeople}
          />
        </TabsContent>
        <TabsContent value="existing">
          <Select value={threadId} onValueChange={setThreadId} disabled={busy}>
            <SelectTrigger className="w-full" aria-label="Thread">
              <SelectValue placeholder="Pick a thread…" />
            </SelectTrigger>
            <SelectContent>
              {threads.map((thread) => (
                <SelectItem key={thread.id} value={thread.id}>
                  {threadTitle(thread)}
                  <span className="text-muted-foreground">
                    {formatDay(thread.date)}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </TabsContent>
      </Tabs>
      <RolePicker
        items={plan.items}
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
      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {describeThreadError(error)}
        </p>
      )}
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={busy}>
            Cancel
          </Button>
        </DialogClose>
        <Button
          type="submit"
          disabled={busy || (tab === 'existing' && !threadId)}
        >
          {tab === 'new'
            ? busy
              ? 'Making…'
              : 'Make thread'
            : busy
              ? 'Adding…'
              : 'Add to thread'}
        </Button>
      </DialogFooter>
    </form>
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
