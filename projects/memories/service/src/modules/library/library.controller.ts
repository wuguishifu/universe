import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { LibraryService } from '@libs/photos-library-core';
import { memoriesRootRouter } from '@projects/memories-contracts';

import { ThreadsService } from '../threads/threads.service';

const router = memoriesRootRouter.library;

/** What each signed-in user with a `memories` grant uploaded, for them alone. */
@UseGuards(ConvexJwtGuard)
@Controller()
export class LibraryController {
  constructor(
    private readonly libraryService: LibraryService,
    private readonly threads: ThreadsService,
  ) {}

  @Implement(router.items)
  public items(@UserId() userId: string) {
    return implement(router.items).handler(({ input: { query } }) =>
      this.libraryService.itemsPage(query, userId),
    );
  }

  @Implement(router.item)
  public item(@UserId() userId: string) {
    return implement(router.item).handler(
      async ({
        input: {
          params: { itemId },
          query,
        },
      }) => {
        const [item, threads] = await Promise.all([
          this.libraryService.item(itemId, query, userId),
          this.threads.ofItem(itemId, userId),
        ]);
        return { ...item, threads };
      },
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
