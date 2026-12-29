'use client';

import { LayersIcon } from 'lucide-react';
import { useRef, useState } from 'react';

import { displayTitle, formatCount } from '@libs/photos-library-client';
import type { SelectedItems } from '@libs/photos-library-web';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  ItemGroup,
} from '@libs/web-ui';
import {
  describeCollectionError,
  useAlbumCollections,
  useGroupItems,
} from '@projects/memories-client';

import { PickRow } from '../items/pick-row';

import { CollectionNameForm } from './collection-name-form';

/** Puts the selected items in a collection of their album: a new one, by its name, or one it has. */
export function GroupItemsButton({
  album,
  items,
  except,
  onGrouped,
}: Pick<SelectedItems, 'items'> & {
  album: Pick<SelectedItems['album'], 'id' | 'title'>;
  /** The collection they're shown in. */
  except?: string;
  /**
   * Gets how many were grouped, and whether that made a collection. It's called once the dialog
   * closes, also when only some were. It's the one from when that opened: that one counts from the
   * total before any were grouped, which is refetched while the dialog's still open.
   */
  onGrouped: (grouped: { count: number; isNew: boolean }) => void;
}) {
  const [open, setOpen] = useState(false);
  /** The one picked, or made: a new one that only got some of them is what trying again adds to. */
  const [target, setTarget] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const collections = useAlbumCollections(album.id);
  const progress = useRef({ count: 0, isNew: false, onGrouped });
  const group = useGroupItems(album.id, {
    onCreated: (id) => {
      setMade(id);
      progress.current.isNew = true;
    },
    // Trying again starts from the first one, so it may not get as far as last time.
    onProgress: (count) => {
      progress.current.count = Math.max(progress.current.count, count);
    },
  });
  const itemIds = items.map((item) => item.id);
  const others = (collections.data ?? []).filter(({ id }) => id !== except);

  const finish = () => {
    const { count, isNew, onGrouped: done } = progress.current;
    if (count > 0) done({ count, isNew });
  };

  const run = async (to: { collectionId: string } | { title: string }) => {
    setTarget('collectionId' in to ? to.collectionId : null);
    try {
      await group.mutateAsync({ itemIds, to });
    } catch {
      // The dialog stays open, saying why.
      return;
    }
    setOpen(false);
    finish();
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (group.isPending) return;
        group.reset();
        setMade(null);
        setOpen(next);
        if (next) progress.current = { count: 0, isNew: false, onGrouped };
        // It failed partway: what did go isn't here to select anymore.
        else finish();
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <LayersIcon data-icon="inline-start" />
          <span className="max-lg:sr-only">Group</span>
        </Button>
      </DialogTrigger>
      <DialogContent showCloseButton={!group.isPending}>
        <DialogHeader>
          <DialogTitle>Group {formatCount(items.length, 'item')}</DialogTitle>
          <DialogDescription>
            {items.length === 1 ? 'It goes' : 'They go'} in a collection in{' '}
            {displayTitle(album.title)}, and out of any other one there.
          </DialogDescription>
        </DialogHeader>
        <CollectionNameForm
          label="Group"
          busyLabel="Grouping…"
          busy={group.isPending && target === null}
          disabled={group.isPending}
          error={group.error && describeCollectionError(group.error)}
          onSubmit={(title) =>
            void run(made === null ? { title } : { collectionId: made })
          }
        />
        {others.length > 0 && (
          <div className="grid min-w-0 gap-1">
            <p className="text-sm text-muted-foreground">
              Or add to one that&apos;s there
            </p>
            <ItemGroup className="-mx-2 max-h-[min(18rem,40dvh)] w-auto min-w-0 gap-0 overflow-y-auto px-2 py-1">
              {others.map((collection) => (
                <PickRow
                  key={collection.id}
                  image={collection.covers[0]?.url}
                  icon={<LayersIcon />}
                  title={collection.title}
                  description={formatCount(collection.itemCount, 'item')}
                  busy={group.isPending && target === collection.id}
                  disabled={group.isPending}
                  onPick={() => void run({ collectionId: collection.id })}
                />
              ))}
            </ItemGroup>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
