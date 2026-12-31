'use client';

import { useRouter } from 'next/navigation';

import {
  formatCount,
  type ItemSelection,
  useAlbumTimeline,
  useItemSelection,
} from '@libs/photos-library-client';
import {
  AlbumFrame,
  EmptyList,
  SelectionBar,
  Timeline,
} from '@libs/photos-library-web';
import { Tabs, TabsList, TabsTrigger } from '@libs/web-ui';
import {
  useAlbumCollections,
  useEntriesTimeline,
} from '@projects/memories-client';
import type { Album } from '@projects/memories-contracts';

import { CollectionTile } from '../collections/collection-tile';
import { GroupItemsButton } from '../collections/group-items-button';
import { NewCollectionButton } from '../collections/name-collection-button';
import { FavoriteItemsButton } from '../favorites/favorite-items-button';
import { useFavoriteMark } from '../favorites/use-favorite-mark';
import { AddItemsButton } from '../items/add-items-button';
import { DeleteItemsButton } from '../items/delete-items-button';
import { MoveItemsButton } from '../items/move-items-button';
import { RemoveItemsButton } from '../items/remove-items-button';

import { albumItemHref, type AlbumView, albumViewHref } from './paths';

/**
 * All of an album, newest first: each collection is one square, where its latest item goes, or
 * with `all`, every item is there by itself. Opening an item shows it over the grid.
 */
export function AlbumPage({ slug, all }: AlbumView & { slug: string }) {
  const selection = useItemSelection();
  return (
    <AlbumFrame slug={slug} selection={selection}>
      {(album) => (
        <>
          <ViewBar album={album} all={all} selection={selection} />
          <AlbumList album={album} all={all} selection={selection} />
        </>
      )}
    </AlbumFrame>
  );
}

/** Switches between the views, once there's a collection to tell them apart, and makes new ones. */
function ViewBar({
  album,
  all,
  selection,
}: AlbumView & { album: Album; selection: ItemSelection }) {
  const router = useRouter();
  const { data: collections = [] } = useAlbumCollections(album.id);
  return (
    <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
      {collections.length > 0 && (
        <>
          <Tabs
            value={all ? 'all' : 'grouped'}
            onValueChange={(value) => {
              // What's selected may not be in the other one.
              selection.end();
              router.push(albumViewHref(album.slug, { all: value === 'all' }));
            }}
          >
            <TabsList>
              <TabsTrigger value="grouped">Grouped</TabsTrigger>
              <TabsTrigger value="all">Everything</TabsTrigger>
            </TabsList>
          </Tabs>
          <p className="text-muted-foreground max-sm:hidden">
            {formatCount(collections.length, 'collection')}
          </p>
        </>
      )}
      <NewCollectionButton album={album} />
    </div>
  );
}

function AlbumList({
  album,
  all,
  selection,
}: AlbumView & { album: Album; selection: ItemSelection }) {
  const everything = useAlbumTimeline(album.id);
  const grouped = useEntriesTimeline(album.id);
  const { items, end } = selection;
  const renderMark = useFavoriteMark();
  return (
    <>
      {selection.active && (
        <SelectionBar selection={selection}>
          <FavoriteItemsButton items={items} onDone={end} />
          <GroupItemsButton album={album} items={items} onGrouped={end} />
          <AddItemsButton album={album} items={items} onAdded={end} />
          <MoveItemsButton album={album} items={items} onRemoved={end} />
          <RemoveItemsButton album={album} items={items} onRemoved={end} />
          <DeleteItemsButton album={album} items={items} onRemoved={end} />
        </SelectionBar>
      )}
      <Timeline
        key={`${album.id} ${all ? 'all' : 'grouped'}`}
        source={all ? everything : grouped}
        selection={selection}
        hrefFor={(item) => albumItemHref(album.slug, item.id, { all })}
        renderMark={renderMark}
        renderOther={(collection, { waiting, selecting }) => (
          <CollectionTile
            collection={collection}
            waiting={waiting}
            disabled={selecting}
          />
        )}
        empty={<EmptyList />}
      />
    </>
  );
}
