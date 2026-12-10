import { Controller, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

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

  @TsRestHandler(router.get)
  public get() {
    return tsRestHandler(router.get, async ({ params: { userId } }) => ({
      status: 200,
      body: await this.cutsService.profile(userId),
    }));
  }

  @TsRestHandler(router.cuts)
  public cuts() {
    return tsRestHandler(
      router.cuts,
      async ({ params: { userId }, query }) => ({
        status: 200,
        body: await this.cutsService.libraryPage(
          { userId, publicOnly: true },
          query,
        ),
      }),
    );
  }

  @TsRestHandler(router.filters)
  public filters() {
    return tsRestHandler(
      router.filters,
      async ({ params: { userId }, query }) => ({
        status: 200,
        body: await this.cutsService.filters(
          { userId, publicOnly: true },
          query,
        ),
      }),
    );
  }
}
