import { Injectable } from '@nestjs/common';

import { AlbumApiError, AlbumEvents } from '@libs/photos-library-core';

import { FavoritesStore } from './favorites.store';

/** Someone's favorites, for them alone (`viewer`): only items in their own library can be. */
@Injectable()
export class FavoritesService {
  constructor(
    private readonly favorites: FavoritesStore,
    private readonly events: AlbumEvents,
  ) {}

  public async ids(viewer: string): Promise<{ itemIds: string[] }> {
    return { itemIds: await this.favorites.ids(viewer) };
  }

  /** Makes items favorites, or not. If one isn't `viewer`'s, nothing changes. */
  public async set(
    { itemIds, favorite }: { itemIds: string[]; favorite: boolean },
    viewer: string,
  ): Promise<{ changed: number }> {
    const changed = await this.favorites.set(itemIds, favorite, viewer);
    if (changed === null) {
      throw new AlbumApiError(
        403,
        'not_uploader',
        'Only items in your own library can be favorites',
      );
    }
    // Their library is read again wherever else they have it open.
    if (changed > 0) this.events.uploadsChanged(viewer);
    return { changed };
  }
}
