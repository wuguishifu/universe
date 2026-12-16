'use client';

import { FolderInputIcon, ImagesIcon } from 'lucide-react';
import { useRef, useState } from 'react';

import {
  displayTitle,
  formatCount,
  useAlbums,
} from '@libs/photos-library-client';
import type { SelectedItems } from '@libs/photos-library-web';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemGroup,
  ItemMedia,
  ItemTitle,
  Spinner,
} from '@libs/web-ui';
import {
  describeMove,
  describeMoveError,
  describeStayed,
  useMoveItems,
} from '@projects/memories-client';
import type { Album } from '@projects/memories-contracts';

/** Moves the selected items to an album picked from a list of the others. */
export function MoveItemsButton({ album, items, onRemoved }: SelectedItems) {
  const [open, setOpen] = useState(false);
  // How many have left since the dialog opened, and `onRemoved` from before they did: it counts from
  // the album's total, which is refetched while the dialog's still open.
  const left = useRef({ count: 0, onRemoved });
  const move = useMoveItems(album.id, (moved) => {
    left.current.count += moved;
  });
  const [target, setTarget] = useState<Album | null>(null);
  const { itemIds, title, body } = describeMove(items);
  const stayed = move.data && target ? describeStayed(move.data, target) : null;

  const finish = () => left.current.onRemoved(left.current.count);

  const moveTo = async (to: Album) => {
    setTarget(to);
    try {
      const moved = await move.mutateAsync({ itemIds, toAlbumId: to.id });
      // Otherwise the dialog stays to say what didn't move, and closing it is what finishes.
      if (!describeStayed(moved, to)) finish();
    } catch {
      // The dialog stays open, saying why.
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (move.isPending) return;
        setOpen(next);
        if (next) {
          move.reset();
          left.current = { count: 0, onRemoved };
        } else if (move.data || left.current.count > 0) {
          // Also when it failed partway: what did move isn't here to select anymore.
          finish();
        }
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">
          <FolderInputIcon data-icon="inline-start" />
          <span className="max-sm:sr-only">Move</span>
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{stayed?.title ?? title}</DialogTitle>
          <DialogDescription>{stayed?.body ?? body}</DialogDescription>
        </DialogHeader>
        {move.error && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {describeMoveError(move.error)}
          </p>
        )}
        {stayed || itemIds.length === 0 ? (
          <DialogFooter>
            <DialogClose asChild>
              <Button>OK</Button>
            </DialogClose>
          </DialogFooter>
        ) : (
          <AlbumPicker
            except={album.id}
            movingTo={move.isPending ? target?.id : undefined}
            onPick={(to) => void moveTo(to)}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Every album the viewer can see but one, to pick from. */
function AlbumPicker({
  except,
  movingTo,
  onPick,
}: {
  except: string;
  /** The album picked, while it's being moved to. */
  movingTo: string | undefined;
  onPick: (album: Album) => void;
}) {
  const albums = useAlbums();
  if (albums.error) {
    return (
      <p role="alert" className="text-sm font-medium text-destructive">
        Couldn&apos;t load your albums.{' '}
        <Button
          variant="link"
          className="h-auto p-0"
          onClick={() => void albums.refetch()}
        >
          Try again
        </Button>
      </p>
    );
  }
  if (!albums.data) {
    return (
      <div className="flex justify-center py-6">
        <Spinner className="size-5 text-muted-foreground" />
      </div>
    );
  }
  const others = albums.data.filter((album) => album.id !== except);
  if (others.length === 0) {
    return (
      <p className="py-4 text-center text-muted-foreground">
        There&apos;s no other album to move to yet.
      </p>
    );
  }
  return (
    <ItemGroup className="-mx-2 max-h-[min(24rem,50dvh)] gap-0 overflow-y-auto px-2 py-1">
      {others.map((album) => (
        <div role="listitem" key={album.id}>
          <Item asChild size="sm">
            <button
              type="button"
              disabled={movingTo !== undefined}
              className="cursor-pointer text-left hover:bg-muted disabled:cursor-default disabled:opacity-60"
              onClick={() => onPick(album)}
            >
              <ItemMedia variant="image" className="size-11! bg-muted">
                {album.cover ? (
                  <img src={album.cover.url} alt="" />
                ) : (
                  <ImagesIcon className="size-5 text-muted-foreground" />
                )}
              </ItemMedia>
              <ItemContent>
                <ItemTitle>{displayTitle(album.title)}</ItemTitle>
                <ItemDescription>
                  {formatCount(album.itemCount, 'item')}
                </ItemDescription>
              </ItemContent>
              {movingTo === album.id && (
                <ItemActions>
                  <Spinner />
                </ItemActions>
              )}
            </button>
          </Item>
        </div>
      ))}
    </ItemGroup>
  );
}
