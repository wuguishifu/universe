import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { LibraryService } from '@libs/photos-library-core';
import { memoriesRootRouter } from '@projects/memories-contracts';

const router = memoriesRootRouter.library;

/** What each signed-in user with a `memories` grant uploaded, for them alone. */
@UseGuards(ConvexJwtGuard)
@Controller()
export class LibraryController {
  constructor(private readonly libraryService: LibraryService) {}

  @Implement(router.items)
  public items(@UserId() userId: string) {
    return implement(router.items).handler(({ input: { query } }) =>
      this.libraryService.itemsPage(query, userId),
    );
  }

  @Implement(router.months)
  public months(@UserId() userId: string) {
    return implement(router.months).handler(({ input: { query } }) =>
      this.libraryService.months(query, userId),
    );
  }

  @Implement(router.itemIds)
  public itemIds(@UserId() userId: string) {
    return implement(router.itemIds).handler(({ input: { query } }) =>
      this.libraryService.itemIds(query, query, userId),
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
      }) => this.libraryService.item(itemId, query, userId),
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
}
