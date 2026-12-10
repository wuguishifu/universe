import { Controller, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { clipperRootRouter } from '@projects/clipper-contracts';

import { CutsService } from './cuts.service';

const router = clipperRootRouter.library;

/** The signed-in user's own cuts. */
@UseGuards(ConvexJwtGuard)
@Controller()
export class LibraryController {
  constructor(private readonly cutsService: CutsService) {}

  @TsRestHandler(router.page)
  public page(@UserId() userId: string) {
    return tsRestHandler(router.page, async ({ query }) => ({
      status: 200,
      body: await this.cutsService.libraryPage(
        { userId, publicOnly: false },
        query,
      ),
    }));
  }

  @TsRestHandler(router.filters)
  public filters(@UserId() userId: string) {
    return tsRestHandler(router.filters, async ({ query }) => ({
      status: 200,
      body: await this.cutsService.filters(
        { userId, publicOnly: false },
        query,
      ),
    }));
  }
}
