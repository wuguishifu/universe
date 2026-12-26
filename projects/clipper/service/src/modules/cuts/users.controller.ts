import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { ConvexJwtGuard } from '@libs/nest-convex-auth';
import { clipperRootRouter } from '@projects/clipper-contracts';

import { CutsService } from './cuts.service';

const router = clipperRootRouter.users;

/**
 * Other users and their public cuts, for any signed-in user. Only public cuts are listed, even to
 * their owner: it's what anyone else sees.
 */
@UseGuards(ConvexJwtGuard)
@Controller()
export class UsersController {
  constructor(private readonly cutsService: CutsService) {}

  @Implement(router.get)
  public get() {
    return implement(router.get).handler(
      ({
        input: {
          params: { userId },
        },
      }) => this.cutsService.profile(userId),
    );
  }

  @Implement(router.cuts)
  public cuts() {
    return implement(router.cuts).handler(
      ({
        input: {
          params: { userId },
          query,
        },
      }) => this.cutsService.libraryPage({ userId, publicOnly: true }, query),
    );
  }

  @Implement(router.filters)
  public filters() {
    return implement(router.filters).handler(
      ({
        input: {
          params: { userId },
          query,
        },
      }) => this.cutsService.filters({ userId, publicOnly: true }, query),
    );
  }
}
