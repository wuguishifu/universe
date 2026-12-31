import { Injectable } from '@nestjs/common';

import {
  AlbumApiError,
  AlbumEvents,
  AlbumsService,
  ItemPresenter,
  ItemsStore,
  type ListPage,
  MediaSigner,
  UploadsService,
} from '@libs/photos-library-core';
import {
  type AlbumEntriesPage,
  type AlbumEntry,
  type AlbumEntryIds,
  type AlbumEntryMonths,
  type AlbumItem,
  type AlbumItemsPage,
  type Collection,
  type CollectionsPage,
  type SelectableItems,
  type ItemIdsQuery,
  type ListMonths,
  MAX_COLLECTION_TITLE_LENGTH,
  type StartedUpload,
  type StartUploadBody,
} from '@projects/memories-contracts';

import { noteCollectionUpload } from './collection-items';
import {
  type CollectionRecord,
  CollectionsStore,
  type Place,
} from './collections.store';

type Paging = { page: number; pageSize: number };

/**
 * An album's named parts, for a signed-in user (`viewer`). Whoever can see the album can do anything to
 * them; one in an album they can't see is `not_found`.
 */
@Injectable()
export class CollectionsService {
  constructor(
    private readonly collections: CollectionsStore,
    private readonly albums: AlbumsService,
    private readonly items: ItemsStore,
    private readonly presenter: ItemPresenter,
    private readonly signer: MediaSigner,
    private readonly events: AlbumEvents,
    private readonly uploads: UploadsService,
  ) {}

  public async list(
    { page, pageSize, albumId }: Paging & { albumId?: string },
    viewer: string,
  ): Promise<CollectionsPage> {
    const { collections, total } = await this.collections.page(viewer, {
      page,
      pageSize,
      albumId,
    });
    return {
      collections: await Promise.all(
        collections.map((collection) => this.toCollection(collection)),
      ),
      ...pageFields({ page, pageSize }, total),
    };
  }

  public async get(collectionId: string, viewer: string): Promise<Collection> {
    return await this.toCollection(await this.find(collectionId, viewer));
  }

  /** Makes a collection of these items of the album, or an empty one to put some in. */
  public async create(
    args: { albumId: string; title: string; itemIds: string[] },
    viewer: string,
  ): Promise<Collection> {
    const { albumId, itemIds } = args;
    const title = validTitle(args.title);
    const collectionId = await this.collections.create(
      { albumId, title },
      itemIds,
      viewer,
    );
    if (collectionId === null) throw notFound(`No album ${albumId}`);
    this.changed(albumId);
    return await this.get(collectionId, viewer);
  }

  public async rename(
    collectionId: string,
    title: string,
    viewer: string,
  ): Promise<Collection> {
    const renamed = await this.collections.rename(
      collectionId,
      validTitle(title),
      viewer,
    );
    if (!renamed) throw noCollection(collectionId);
    this.changed(renamed.albumId);
    return await this.get(collectionId, viewer);
  }

  public async delete(collectionId: string, viewer: string): Promise<void> {
    const deleted = await this.collections.delete(collectionId, viewer);
    if (!deleted) throw noCollection(collectionId);
    this.changed(deleted.albumId);
  }

  /** Starts an upload into the collection and its album (see `UploadsService.start`). */
  public async startUpload(
    collectionId: string,
    body: Omit<StartUploadBody, 'albumId'>,
    viewer: string,
  ): Promise<StartedUpload> {
    const { id, album } = await this.find(collectionId, viewer);
    return await this.uploads.start(
      viewer,
      { ...body, albumId: album.id },
      (tx, uploadId) => noteCollectionUpload(tx, uploadId, id),
    );
  }

  public async addItems(
    collectionId: string,
    itemIds: string[],
    viewer: string,
  ): Promise<{ added: number }> {
    const result = await this.collections.addItems(
      collectionId,
      itemIds,
      viewer,
    );
    if (!result) throw noCollection(collectionId);
    if (result.added > 0) this.changed(result.albumId);
    return { added: result.added };
  }

  public async removeItems(
    collectionId: string,
    itemIds: string[],
    viewer: string,
  ): Promise<{ removed: number }> {
    const result = await this.collections.removeItems(
      collectionId,
      itemIds,
      viewer,
    );
    if (!result) throw noCollection(collectionId);
    if (result.removed > 0) this.changed(result.albumId);
    return { removed: result.removed };
  }

  public async itemsPage(
    collectionId: string,
    query: ListPage,
    viewer: string,
  ): Promise<AlbumItemsPage> {
    const { album } = await this.find(collectionId, viewer);
    const { itemIds, total } = await this.collections.itemsPage(
      collectionId,
      query,
    );
    const listed = await this.items.listedByIds(itemIds);
    return await this.presenter.page(
      { items: itemIds.flatMap((id) => listed.get(id) ?? []), total },
      query,
      album.id,
      viewer,
    );
  }

  /** How many of `itemsPage`'s items were taken each month. */
  public async months(
    collectionId: string,
    timeZone: string,
    viewer: string,
  ): Promise<ListMonths> {
    await this.find(collectionId, viewer);
    return {
      months: await this.collections.itemMonths(collectionId, timeZone),
    };
  }

  /** Some of `itemsPage`'s items, to select, as `AlbumsService.itemIds` does. */
  public async itemIds(
    collectionId: string,
    which: ItemIdsQuery,
    viewer: string,
  ): Promise<SelectableItems> {
    await this.find(collectionId, viewer);
    const found = await this.collections.itemIds(collectionId, which);
    if (!found) throw notFound('One of those items is not in the collection');
    return this.presenter.ids(found, viewer);
  }

  public async item(
    collectionId: string,
    itemId: string,
    viewer: string,
  ): Promise<AlbumItem> {
    const { album } = await this.find(collectionId, viewer);
    const place = await this.collections.placeInCollection(
      collectionId,
      itemId,
    );
    return await this.placed(itemId, place, album.id, viewer);
  }

  /** A page of the album with each of its collections as one entry. */
  public async entriesPage(
    albumId: string,
    query: ListPage,
    viewer: string,
  ): Promise<AlbumEntriesPage> {
    await this.checkAlbum(albumId, viewer);
    const { entries, total } = await this.collections.entriesPage(
      albumId,
      query,
    );
    const [items, collections] = await Promise.all([
      this.items.listedByIds(entries.flatMap((entry) => entry.itemId ?? [])),
      this.collections.byIds(
        entries.flatMap((entry) => entry.collectionId ?? []),
      ),
    ]);
    const shown = await Promise.all(
      entries.map(
        async ({ itemId, collectionId }): Promise<AlbumEntry | null> => {
          const item = items.get(itemId ?? '');
          if (item) {
            return {
              type: 'item',
              item: await this.presenter.summary(item, albumId, viewer),
            };
          }
          const collection = collections.get(collectionId ?? '');
          return collection
            ? {
                type: 'collection',
                collection: await this.toCollection(collection),
              }
            : null;
        },
      ),
    );
    return {
      // One can be gone since the page was read.
      entries: shown.flatMap((entry) => entry ?? []),
      ...pageFields(query, total),
    };
  }

  /** How many of `entriesPage`'s entries each month has. */
  public async entryMonths(
    albumId: string,
    timeZone: string,
    viewer: string,
  ): Promise<AlbumEntryMonths> {
    await this.checkAlbum(albumId, viewer);
    return { months: await this.collections.entryMonths(albumId, timeZone) };
  }

  /** Which entries of `entriesPage`'s, as `AlbumsService.itemIds` does its items. */
  public async entryIds(
    albumId: string,
    which: ItemIdsQuery,
    viewer: string,
  ): Promise<AlbumEntryIds> {
    await this.checkAlbum(albumId, viewer);
    const found = await this.collections.entryIds(albumId, which);
    if (!found) throw notFound('One of those items is not in the album');
    return {
      entries: found.flatMap(
        ({ itemId, collectionId, uploadedBy }): AlbumEntryIds['entries'] => {
          if (collectionId !== null) {
            return [{ type: 'collection', id: collectionId }];
          }
          if (itemId === null) return [];
          const { items } = this.presenter.ids(
            [{ id: itemId, uploadedBy }],
            viewer,
          );
          return items.map((item) => ({ type: 'item', ...item }));
        },
      ),
    };
  }

  /** An item of the album, among those of `entriesPage`'s that aren't in a collection. */
  public async entryItem(
    albumId: string,
    itemId: string,
    viewer: string,
  ): Promise<AlbumItem> {
    await this.checkAlbum(albumId, viewer);
    const place = await this.collections.placeInEntries(albumId, itemId);
    return await this.placed(itemId, place, albumId, viewer);
  }

  private async placed(
    itemId: string,
    place: Place | null,
    albumId: string,
    viewer: string,
  ): Promise<AlbumItem> {
    if (!place) throw notFound(`No item ${itemId}`);
    const { prevId, nextId, position } = place;
    const listed = await this.items.listedByIds(
      [itemId, prevId, nextId].flatMap((id) => id ?? []),
    );
    // As Postgres writes it, whatever case the URL has it in.
    const item = listed.get(itemId.toLowerCase());
    if (!item) throw notFound(`No item ${itemId}`);
    return await this.presenter.item(
      {
        item,
        prev: listed.get(prevId ?? '') ?? null,
        next: listed.get(nextId ?? '') ?? null,
        position,
      },
      albumId,
      viewer,
    );
  }

  private async find(
    collectionId: string,
    viewer: string,
  ): Promise<CollectionRecord> {
    const collection = await this.collections.get(collectionId, viewer);
    if (!collection) throw noCollection(collectionId);
    return collection;
  }

  private async checkAlbum(albumId: string, viewer: string): Promise<void> {
    if (!(await this.albums.canSee(albumId, viewer))) {
      throw notFound(`No album ${albumId}`);
    }
  }

  /** The album looks different, and so does the list of everyone's collections who can see it. */
  private changed(albumId: string): void {
    this.events.albumChanged(albumId);
    this.events.albumsChanged(albumId);
  }

  private async toCollection({
    covers,
    startAt,
    endAt,
    createdAt,
    ...collection
  }: CollectionRecord): Promise<Collection> {
    const signed = await Promise.all(
      covers.map((cover) => this.signer.media(cover)),
    );
    return {
      ...collection,
      startAt: startAt?.getTime() ?? null,
      endAt: endAt?.getTime() ?? null,
      createdAt: createdAt.getTime(),
      covers: signed.flatMap((cover) => cover ?? []),
    };
  }
}

function pageFields({ page, pageSize }: Paging, total: number) {
  return { page, pageSize, pageCount: Math.ceil(total / pageSize), total };
}

function validTitle(value: string): string {
  const title = value.trim();
  if (!title) throw new AlbumApiError(400, 'empty_title', 'Give it a title');
  if (title.length > MAX_COLLECTION_TITLE_LENGTH) {
    throw new AlbumApiError(400, 'title_too_long', 'That title is too long');
  }
  return title;
}

function notFound(message: string): AlbumApiError {
  return new AlbumApiError(404, 'not_found', message);
}

function noCollection(collectionId: string): AlbumApiError {
  return notFound(`No collection ${collectionId}`);
}
