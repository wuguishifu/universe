import { Injectable } from '@nestjs/common';

import type { AlbumItem, AlbumItemsPage } from '@libs/photos-library-contracts';

import { AlbumsService } from '../albums/albums.service';
import { AlbumApiError } from '../common/album-error';
import { ItemPresenter } from '../common/item-presenter.service';
import { ItemsStore } from '../store/items.store';

/** Someone's library: everything they uploaded, in albums or not, for them alone (`viewer`). */
@Injectable()
export class LibraryService {
  constructor(
    private readonly items: ItemsStore,
    private readonly albums: AlbumsService,
    private readonly presenter: ItemPresenter,
  ) {}

  /** Newest first. With `unfiled`, only what's in no album (or the app's `filedElsewhere`). */
  public async itemsPage(
    query: { page: number; pageSize: number; unfiled: boolean },
    viewer: string,
  ): Promise<AlbumItemsPage> {
    const found = await this.items.libraryPage(viewer, query);
    return await this.presenter.page(found, query, null, viewer);
  }

  /** The item among `itemsPage`'s, and the albums it's in that `viewer` can see. */
  public async item(
    itemId: string,
    options: { unfiled: boolean },
    viewer: string,
  ): Promise<
    AlbumItem & { albums: { id: string; slug: string; title: string }[] }
  > {
    const found = await this.items.libraryItem(itemId, viewer, options);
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
