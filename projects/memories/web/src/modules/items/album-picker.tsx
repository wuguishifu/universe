'use client';

import { ImagesIcon } from 'lucide-react';
import { useState } from 'react';

import {
  describeAlbumError,
  displayTitle,
  formatCount,
  useAlbums,
  useCreateAlbum,
} from '@libs/photos-library-client';
import {
  Button,
  Input,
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
  type Album,
  MAX_ALBUM_TITLE_LENGTH,
} from '@projects/memories-contracts';

/** Every album the viewer can see, but `except`, to pick from, or a new one. */
export function AlbumPicker({
  except,
  picked,
  onPick,
}: {
  except: string | undefined;
  /** The album picked, while something's being done with it. */
  picked: string | undefined;
  onPick: (album: Album) => void;
}) {
  const albums = useAlbums();
  const busy = picked !== undefined;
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
  return (
    <div className="grid min-w-0 gap-3">
      <NewAlbum disabled={busy} onCreated={onPick} />
      {others.length > 0 && (
        <ItemGroup className="-mx-2 max-h-[min(24rem,50dvh)] gap-0 overflow-y-auto px-2 py-1">
          {others.map((album) => (
            <div role="listitem" key={album.id}>
              <Item asChild size="sm">
                <button
                  type="button"
                  disabled={busy}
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
                  {picked === album.id && (
                    <ItemActions>
                      <Spinner />
                    </ItemActions>
                  )}
                </button>
              </Item>
            </div>
          ))}
        </ItemGroup>
      )}
    </div>
  );
}

/** Makes an album by title, and picks it. */
function NewAlbum({
  disabled,
  onCreated,
}: {
  disabled: boolean;
  onCreated: (album: Album) => void;
}) {
  const createAlbum = useCreateAlbum();
  const [title, setTitle] = useState('');
  const busy = disabled || createAlbum.isPending;

  const create = async () => {
    try {
      const album = await createAlbum.mutateAsync({ title });
      // So it can't be made twice if what comes next fails: it's in the list now.
      setTitle('');
      onCreated(album);
    } catch {
      // Said below.
    }
  };

  return (
    <form
      className="grid gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (title.trim() && !busy) void create();
      }}
    >
      <div className="flex gap-2">
        <Input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="New album…"
          aria-label="New album's title"
          maxLength={MAX_ALBUM_TITLE_LENGTH}
          autoComplete="off"
          disabled={busy}
        />
        <Button
          type="submit"
          variant="outline"
          disabled={busy || !title.trim()}
        >
          {createAlbum.isPending ? 'Creating…' : 'Create'}
        </Button>
      </div>
      {createAlbum.error && (
        <p role="alert" className="text-sm font-medium text-destructive">
          {describeAlbumError(createAlbum.error)}
        </p>
      )}
    </form>
  );
}
