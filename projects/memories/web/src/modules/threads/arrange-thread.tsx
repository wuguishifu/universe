'use client';

import {
  ArrowDownIcon,
  ArrowDownUpIcon,
  ArrowRightLeftIcon,
  ArrowUpIcon,
  XIcon,
} from 'lucide-react';
import { useState } from 'react';

import { formatTakenAt } from '@libs/photos-library-client';
import {
  Button,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from '@libs/web-ui';
import {
  describeThreadError,
  dropThreadItem,
  moveThreadItem,
  switchThreadRole,
  type ThreadArrangement,
  useArrangeThread,
} from '@projects/memories-client';
import type { Thread } from '@projects/memories-contracts';

/**
 * Puts a thread's items in order, switches them between the chat and its context, and takes them out.
 * Nothing changes until it's saved. What's added to the thread meanwhile stays, after the rest.
 */
export function ArrangeThread({
  thread,
  onDone,
}: {
  thread: Thread;
  onDone: () => void;
}) {
  const save = useArrangeThread(thread.id);
  const [arrangement, setArrangement] = useState<ThreadArrangement>(() => ({
    screenshots: thread.screenshots.map((item) => item.id),
    context: thread.context.map((item) => item.id),
  }));
  const [removed, setRemoved] = useState<string[]>([]);
  const items = new Map(
    [...thread.screenshots, ...thread.context].map((item) => [item.id, item]),
  );

  const list = (role: keyof ThreadArrangement) => {
    // Ones deleted meanwhile are gone from the thread too.
    const ids = arrangement[role].filter((id) => items.has(id));
    const isChat = role === 'screenshots';
    return (
      <section aria-label={isChat ? 'Screenshots' : 'Context'}>
        <div className="mb-2 flex h-9 items-center justify-between gap-2">
          <h2 className="font-display text-lg font-semibold">
            {isChat ? 'Screenshots' : 'Context'}
          </h2>
          {ids.length > 1 && (
            <Button
              variant="ghost"
              size="sm"
              disabled={save.isPending}
              onClick={() =>
                setArrangement({
                  ...arrangement,
                  [role]: [...arrangement[role]].reverse(),
                })
              }
            >
              <ArrowDownUpIcon data-icon="inline-start" /> Reverse
            </Button>
          )}
        </div>
        {ids.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing here.</p>
        ) : (
          <ItemGroup className="gap-1.5">
            {ids.map((id, i) => {
              const item = items.get(id);
              if (!item) return null;
              return (
                <div role="listitem" key={id}>
                  <Item variant="outline" size="sm" className="flex-nowrap">
                    <ItemMedia
                      variant="image"
                      // Big enough to tell one screenshot from another.
                      className="h-28! w-18! bg-muted *:object-top"
                    >
                      {item.thumb && <img src={item.thumb.url} alt="" />}
                    </ItemMedia>
                    <ItemContent className="min-w-0">
                      <ItemTitle className="block w-full truncate">
                        {item.name}
                      </ItemTitle>
                      <ItemDescription className="truncate">
                        {formatTakenAt(item.takenAt)}
                      </ItemDescription>
                    </ItemContent>
                    <ItemActions className="gap-0 sm:gap-1">
                      <RowButton
                        label={`Move ${item.name} up`}
                        Icon={ArrowUpIcon}
                        disabled={save.isPending || i === 0}
                        onClick={() =>
                          setArrangement(moveThreadItem(arrangement, id, -1))
                        }
                      />
                      <RowButton
                        label={`Move ${item.name} down`}
                        Icon={ArrowDownIcon}
                        disabled={save.isPending || i === ids.length - 1}
                        onClick={() =>
                          setArrangement(moveThreadItem(arrangement, id, 1))
                        }
                      />
                      <RowButton
                        label={`Move ${item.name} to ${isChat ? 'context' : 'the screenshots'}`}
                        Icon={ArrowRightLeftIcon}
                        disabled={save.isPending}
                        onClick={() =>
                          setArrangement(switchThreadRole(arrangement, id))
                        }
                      />
                      <RowButton
                        label={`Take ${item.name} out of the thread`}
                        Icon={XIcon}
                        disabled={save.isPending}
                        onClick={() => {
                          setArrangement(dropThreadItem(arrangement, id));
                          setRemoved([...removed, id]);
                        }}
                      />
                    </ItemActions>
                  </Item>
                </div>
              );
            })}
          </ItemGroup>
        )}
      </section>
    );
  };

  return (
    <>
      <div
        role="toolbar"
        aria-label="Arranging"
        className="sticky top-[calc(var(--album-sticky-top,0px)+0.5rem)] z-20 mb-6 flex items-center gap-2 rounded-xl border bg-card/95 p-2 pl-4 shadow-lg backdrop-blur"
      >
        <p className="min-w-0 flex-1 text-sm" role="status">
          {save.error ? (
            <span className="font-medium text-destructive">
              {describeThreadError(save.error)}
            </span>
          ) : removed.length > 0 ? (
            `Taking out ${removed.length.toLocaleString()}, which ${removed.length === 1 ? 'stays' : 'stay'} in your library`
          ) : (
            <>
              <span className="sm:hidden">Arranging</span>
              <span className="max-sm:hidden">
                Put them in order, or switch them between the chat and its
                context
              </span>
            </>
          )}
        </p>
        <Button variant="outline" disabled={save.isPending} onClick={onDone}>
          Cancel
        </Button>
        <Button
          disabled={save.isPending}
          onClick={() =>
            save.mutate({ arrangement, removed }, { onSuccess: onDone })
          }
        >
          {save.isPending ? 'Saving…' : 'Save'}
        </Button>
      </div>
      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-2">
        {list('screenshots')}
        {list('context')}
      </div>
    </>
  );
}

function RowButton({
  label,
  Icon,
  disabled,
  onClick,
}: {
  label: string;
  Icon: typeof XIcon;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon />
    </Button>
  );
}
