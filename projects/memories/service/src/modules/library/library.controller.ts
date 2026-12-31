import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { type LibraryFilter, LibraryService } from '@libs/photos-library-core';
import { memoriesRootRouter } from '@projects/memories-contracts';

import { FavoritesService } from './favorites.service';
import { isFavoriteOf } from './favorites.store';

const router = memoriesRootRouter.library;

/** What each signed-in user with a `memories` grant uploaded, for them alone. */
@UseGuards(ConvexJwtGuard)
@Controller()
export class LibraryController {
  constructor(
    private readonly libraryService: LibraryService,
    private readonly favoritesService: FavoritesService,
  ) {}

  @Implement(router.items)
  public items(@UserId() userId: string) {
    return implement(router.items).handler(({ input: { query } }) =>
      this.libraryService.itemsPage(query, filterOf(query, userId), userId),
    );
  }

  @Implement(router.months)
  public months(@UserId() userId: string) {
    return implement(router.months).handler(({ input: { query } }) =>
      this.libraryService.months(query, filterOf(query, userId), userId),
    );
  }

  @Implement(router.itemIds)
  public itemIds(@UserId() userId: string) {
    return implement(router.itemIds).handler(({ input: { query } }) =>
      this.libraryService.itemIds(query, filterOf(query, userId), userId),
    );
  }

  @Implement(router.item)
  public item(@UserId() userId: string) {
    return implement(router.item).handler(
      ({
        input: {
          params: { itemId },
          query,
        },
      }) => this.libraryService.item(itemId, filterOf(query, userId), userId),
    );
  }

  @Implement(router.deleteItems)
  public deleteItems(@UserId() userId: string) {
    return implement(router.deleteItems).handler(
      ({
        input: {
          body: { itemIds },
        },
      }) => this.libraryService.deleteItems(itemIds, userId),
    );
  }

  @Implement(router.favoriteIds)
  public favoriteIds(@UserId() userId: string) {
    return implement(router.favoriteIds).handler(() =>
      this.favoritesService.ids(userId),
    );
  }

  @Implement(router.setFavorites)
  public setFavorites(@UserId() userId: string) {
    return implement(router.setFavorites).handler(({ input: { body } }) =>
      this.favoritesService.set(body, userId),
    );
  }
}

function filterOf(
  { unfiled, favorites }: { unfiled: boolean; favorites: boolean },
  userId: string,
): LibraryFilter {
  return { unfiled, only: favorites ? isFavoriteOf(userId) : undefined };
}
