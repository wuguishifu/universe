'use client';

import { useQuery } from 'convex/react';
import { UsersIcon, XIcon } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { displayTitle } from '@libs/photos-library-client';
import {
  Avatar,
  AvatarFallback,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Spinner,
} from '@libs/web-ui';
import { api } from '@platform/convex-contracts';
import {
  describeMemberError,
  describeSharing,
  type MemberRow as MemberRowState,
  useAddMember,
  useAlbumMembers,
  useMemoriesService,
  useRemoveMember,
} from '@projects/memories-client';
import type { Album } from '@projects/memories-contracts';

import { ALBUMS_PATH } from '../albums/paths';

/** Opens who the album is shared with: its owner adds and removes people, a member can leave. */
export function ShareButton({ album }: { album: Album }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="lg" onClick={() => setOpen(true)}>
        <UsersIcon data-icon="inline-start" />
        Share
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          {/* Mounted only while open, so it fetches who's there each time. */}
          {open && <SharePanel album={album} onClose={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function SharePanel({ album, onClose }: { album: Album; onClose: () => void }) {
  const { userId } = useMemoriesService();
  const router = useRouter();
  const members = useAlbumMembers(album.id);
  // Everyone who can use memories, to show members by name and to add from.
  const people = useQuery(api.memories.people.list);
  const add = useAddMember(album.id);
  const remove = useRemoveMember(album.id);
  const [error, setError] = useState<string | null>(null);

  const { isOwner, rows, addable } = describeSharing(
    members.data ?? [],
    people ?? [],
    userId,
  );
  const busy = add.isPending || remove.isPending;

  const run = async (action: () => Promise<unknown>) => {
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(describeMemberError(e));
    }
  };

  const leave = () =>
    run(async () => {
      if (!userId) return;
      await remove.mutateAsync(userId);
      onClose();
      router.push(ALBUMS_PATH);
    });

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Share {displayTitle(album.title)}</DialogTitle>
        <DialogDescription>
          Everyone here can see this album, upload to it and change its date.
          {isOwner && " Only you can change who's here."}
        </DialogDescription>
      </DialogHeader>

      {members.error ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {describeMemberError(members.error)}
        </p>
      ) : members.data === undefined || people === undefined ? (
        // Waits for people too, or every member would show as without access until it loads.
        <div className="flex justify-center py-6">
          <Spinner className="size-5 text-muted-foreground" />
        </div>
      ) : (
        <ItemGroup className="gap-1">
          {rows.map((row) => (
            <MemberRow
              key={row.member.userId}
              row={row}
              busy={busy}
              onRemove={() => run(() => remove.mutateAsync(row.member.userId))}
              onLeave={leave}
            />
          ))}
        </ItemGroup>
      )}

      {isOwner && (
        <Select
          // Always back to the placeholder: picking someone adds them.
          value=""
          disabled={busy || people === undefined || addable.length === 0}
          onValueChange={(id) => void run(() => add.mutateAsync(id))}
        >
          <SelectTrigger className="w-full" aria-label="Add someone">
            <SelectValue
              placeholder={
                people !== undefined && addable.length === 0
                  ? 'Everyone who can use Memories is here'
                  : 'Add someone…'
              }
            />
          </SelectTrigger>
          <SelectContent>
            {addable.map((person) => (
              <SelectItem key={person.userId} value={person.userId}>
                {person.name}
                {person.name !== person.email && (
                  <span className="text-muted-foreground">{person.email}</span>
                )}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}

      {error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function MemberRow({
  row: { member, person, name, isViewer, canRemove, canLeave },
  busy,
  onRemove,
  onLeave,
}: {
  row: MemberRowState;
  busy: boolean;
  onRemove: () => void;
  onLeave: () => void;
}) {
  return (
    <Item size="sm" className="px-0">
      <ItemMedia>
        <Avatar>
          <AvatarFallback className="uppercase">
            {person?.name[0] ?? '?'}
          </AvatarFallback>
        </Avatar>
      </ItemMedia>
      <ItemContent>
        <ItemTitle>
          {name}
          {isViewer && <span className="text-muted-foreground">(you)</span>}
        </ItemTitle>
        {person && person.name !== person.email && (
          <ItemDescription>{person.email}</ItemDescription>
        )}
      </ItemContent>
      <ItemActions>
        {member.role === 'owner' ? (
          <Badge variant="secondary">Owner</Badge>
        ) : canRemove ? (
          <Button
            variant="ghost"
            size="icon"
            disabled={busy}
            aria-label={`Remove ${name}`}
            onClick={onRemove}
          >
            <XIcon />
          </Button>
        ) : canLeave ? (
          <Button variant="outline" size="sm" disabled={busy} onClick={onLeave}>
            Leave
          </Button>
        ) : null}
      </ItemActions>
    </Item>
  );
}
