'use client';

import { ImagesIcon, PlusIcon } from 'lucide-react';

import {
  displayTitle,
  formatCount,
  useAlbums,
} from '@libs/photos-library-client';
import { Button, ItemGroup, Spinner } from '@libs/web-ui';
import type { Album } from '@projects/memories-contracts';

import { PickRow } from './pick-row';

/** Every album the viewer can see, but `except`, to pick from, or a new one. */
export function AlbumPicker({
  except,
  picked,
  onPick,
  onNew,
}: {
  except: string | undefined;
  /** The album picked, while something's being done with it. */
  picked: string | undefined;
  onPick: (album: Album) => void;
  onNew: () => void;
}) {
  const albums = useAlbums();
  const busy = picked !== undefined;
  return (
    <ItemGroup className="-mx-2 w-auto max-h-[min(24rem,50dvh)] min-w-0 gap-0 overflow-y-auto px-2 py-1">
      <PickRow
        icon={<PlusIcon />}
        title="New album"
        disabled={busy}
        onPick={onNew}
      />
      {albums.error ? (
        <p role="alert" className="py-2 text-sm font-medium text-destructive">
          Couldn&apos;t load your albums.{' '}
          <Button
            variant="link"
            className="h-auto p-0"
            onClick={() => void albums.refetch()}
          >
            Try again
          </Button>
        </p>
      ) : !albums.data ? (
        <Spinner className="mx-auto my-6 size-5 text-muted-foreground" />
      ) : (
        albums.data
          .filter((album) => album.id !== except)
          .map((album) => (
            <PickRow
              key={album.id}
              image={album.cover?.url}
              icon={<ImagesIcon />}
              title={displayTitle(album.title)}
              description={formatCount(album.itemCount, 'item')}
              busy={picked === album.id}
              disabled={busy}
              onPick={() => onPick(album)}
            />
          ))
      )}
    </ItemGroup>
  );
}
