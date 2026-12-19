import { Controller, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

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

  @TsRestHandler(router.items)
  public items(@UserId() userId: string) {
    return tsRestHandler(router.items, async ({ query }) => ({
      status: 200,
      body: await this.libraryService.itemsPage(query, userId),
    }));
  }

  @TsRestHandler(router.item)
  public item(@UserId() userId: string) {
    return tsRestHandler(router.item, async ({ params: { itemId }, query }) => {
      const [item, threads] = await Promise.all([
        this.libraryService.item(itemId, query, userId),
        this.threads.ofItem(itemId, userId),
      ]);
      return { status: 200, body: { ...item, threads } };
    });
  }

  @TsRestHandler(router.deleteItems)
  public deleteItems(@UserId() userId: string) {
    return tsRestHandler(router.deleteItems, async ({ body: { itemIds } }) => ({
      status: 200,
      body: await this.libraryService.deleteItems(itemIds, userId),
    }));
  }
}
