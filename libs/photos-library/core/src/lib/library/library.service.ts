import { Injectable } from '@nestjs/common';

import type {
  AlbumItem,
  AlbumItemsPage,
  SelectableItems,
  ItemIdsQuery,
  ListMonths,
} from '@libs/photos-library-contracts';

import { AlbumsService } from '../albums/albums.service';
import { AlbumApiError } from '../common/album-error';
import { ItemPresenter } from '../common/item-presenter.service';
import {
  ItemsStore,
  type LibraryFilter,
  type ListPage,
} from '../store/items.store';

/** Someone's library: everything they uploaded, in albums or not, for them alone (`viewer`). */
@Injectable()
export class LibraryService {
  constructor(
    private readonly items: ItemsStore,
    private readonly albums: AlbumsService,
    private readonly presenter: ItemPresenter,
  ) {}

  /** Newest first, or only what the filter picks. */
  public async itemsPage(
    query: ListPage,
    filter: LibraryFilter,
    viewer: string,
  ): Promise<AlbumItemsPage> {
    const found = await this.items.libraryPage(viewer, query, filter);
    return await this.presenter.page(found, query, null, viewer);
  }

  /** How many of `itemsPage`'s items were taken each month. */
  public async months(
    { timeZone }: { timeZone: string },
    filter: LibraryFilter,
    viewer: string,
  ): Promise<ListMonths> {
    return { months: await this.items.libraryMonths(viewer, timeZone, filter) };
  }

  /** Some of `itemsPage`'s items, to select, as `AlbumsService.itemIds` does. */
  public async itemIds(
    which: ItemIdsQuery,
    filter: LibraryFilter,
    viewer: string,
  ): Promise<SelectableItems> {
    const found = await this.items.libraryIds(viewer, which, filter);
    if (!found) {
      throw new AlbumApiError(404, 'not_found', 'One of those items is gone');
    }
    return this.presenter.ids(found, viewer);
  }

  /** The item among `itemsPage`'s, and the albums it's in that `viewer` can see. */
  public async item(
    itemId: string,
    filter: LibraryFilter,
    viewer: string,
  ): Promise<
    AlbumItem & { albums: { id: string; slug: string; title: string }[] }
  > {
    const found = await this.items.libraryItem(itemId, viewer, filter);
    if (!found) {
      throw new AlbumApiError(404, 'not_found', `No item ${itemId}`);
    }
    return {
      ...(await this.presenter.item(found, null, viewer)),
      albums: found.albums,
    };
  }

  /**
   * Deletes items for good, as `AlbumsService.deleteItems` does, whether they're in albums or not. IDs
   * that aren't items are skipped. If one isn't `viewer`'s, none are deleted.
   */
  public async deleteItems(
    itemIds: string[],
    viewer: string,
  ): Promise<{ deleted: number }> {
    return this.albums.finishDelete(
      await this.items.deleteFromLibrary(itemIds, viewer),
      viewer,
    );
  }
}
