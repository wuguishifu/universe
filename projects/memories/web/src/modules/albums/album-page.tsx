'use client';

import { useRouter } from 'next/navigation';

import {
  formatCount,
  isNotFound,
  type ItemSelection,
  useAlbumItems,
  useItemSelection,
} from '@libs/photos-library-client';
import {
  AlbumFrame,
  EMPTY_ALBUM,
  ItemGrid,
  ItemGridTile,
  PagedList,
  TileGrid,
} from '@libs/photos-library-web';
import { Tabs, TabsList, TabsTrigger } from '@libs/web-ui';
import {
  entriesOf,
  useAlbumCollections,
  useAlbumEntries,
} from '@projects/memories-client';
import type { Album } from '@projects/memories-contracts';

import { CollectionTile } from '../collections/collection-tile';
import { GroupItemsButton } from '../collections/group-items-button';
import { NewCollectionButton } from '../collections/name-collection-button';
import { AddItemsButton } from '../items/add-items-button';
import { DeleteItemsButton } from '../items/delete-items-button';
import { MoveItemsButton } from '../items/move-items-button';
import { RemoveItemsButton } from '../items/remove-items-button';

import { albumItemHref, type AlbumView, albumViewHref } from './paths';

/**
 * A page of an album, oldest first: each collection is one square, where its earliest item goes, or
 * with `all`, every item is there by itself. Opening an item shows it over the grid.
 */
export function AlbumPage({
  slug,
  all,
  page,
}: AlbumView & { slug: string; page: number }) {
  const selection = useItemSelection();
  return (
    <AlbumFrame slug={slug} selection={selection}>
      {(album) => (
        <>
          <ViewBar album={album} all={all} selection={selection} />
          <AlbumList
            album={album}
            all={all}
            page={page}
            selection={selection}
          />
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
  page,
  selection,
}: AlbumView & { album: Album; page: number; selection: ItemSelection }) {
  const items = useAlbumItems(album.id, page, { enabled: all });
  const entries = useAlbumEntries(album.id, page, { enabled: !all });
  const { data, error, isPlaceholderData: stale } = all ? items : entries;
  // They're gone when the album is, which its own query is about to say.
  if (error && !isNotFound(error)) throw error;
  const pageItems = data?.items ?? [];
  const hrefFor = (item: { id: string }) =>
    albumItemHref(album.slug, item.id, { all });

  return (
    <PagedList
      list={data}
      page={page}
      pageItems={pageItems}
      selection={selection}
      selectionActions={({ items: selected, onRemoved }) => (
        <>
          <GroupItemsButton
            album={album}
            items={selected}
            // With everything showing they're still there. Grouped, a new collection takes their place.
            onGrouped={({ isNew }) =>
              onRemoved(all ? 0 : selected.length - (isNew ? 1 : 0))
            }
          />
          <AddItemsButton
            album={album}
            items={selected}
            // Adding leaves them here.
            onAdded={() => onRemoved(0)}
          />
          <MoveItemsButton
            album={album}
            items={selected}
            onRemoved={onRemoved}
          />
          <RemoveItemsButton
            album={album}
            items={selected}
            onRemoved={onRemoved}
          />
          <DeleteItemsButton
            album={album}
            items={selected}
            onRemoved={onRemoved}
          />
        </>
      )}
      hrefFor={(n) => albumViewHref(album.slug, { all, page: n })}
      empty={EMPTY_ALBUM}
    >
      {all ? (
        <ItemGrid
          items={pageItems}
          selection={selection}
          hrefFor={hrefFor}
          stale={stale}
        />
      ) : (
        <TileGrid stale={stale}>
          {entries.data &&
            entriesOf(entries.data).map((entry) =>
              entry.type === 'collection' ? (
                <li key={entry.collection.id}>
                  <CollectionTile
                    collection={entry.collection}
                    disabled={selection.active}
                  />
                </li>
              ) : (
                <li key={entry.item.id}>
                  <ItemGridTile
                    item={entry.item}
                    selection={selection}
                    pageItems={pageItems}
                    href={hrefFor(entry.item)}
                  />
                </li>
              ),
            )}
        </TileGrid>
      )}
    </PagedList>
  );
}
