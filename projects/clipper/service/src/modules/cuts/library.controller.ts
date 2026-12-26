import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { clipperRootRouter } from '@projects/clipper-contracts';

import { CutsService } from './cuts.service';

const router = clipperRootRouter.library;

/** The signed-in user's own cuts. */
@UseGuards(ConvexJwtGuard)
@Controller()
export class LibraryController {
  constructor(private readonly cutsService: CutsService) {}

  @Implement(router.page)
  public page(@UserId() userId: string) {
    return implement(router.page).handler(({ input: { query } }) =>
      this.cutsService.libraryPage({ userId, publicOnly: false }, query),
    );
  }

  @Implement(router.filters)
  public filters(@UserId() userId: string) {
    return implement(router.filters).handler(({ input: { query } }) =>
      this.cutsService.filters({ userId, publicOnly: false }, query),
    );
  }
}
