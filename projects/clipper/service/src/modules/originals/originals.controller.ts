import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';
import { ORPCError } from '@orpc/server';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { clipperRootRouter } from '@projects/clipper-contracts';

import { OriginalsService } from './originals.service';

const router = clipperRootRouter.originals;

const notFound = (clipId: string) =>
  new ORPCError('NOT_FOUND', { message: `No original ${clipId}` });

/** The signed-in user's originals, and the editor that cuts one by hand. */
@UseGuards(ConvexJwtGuard)
@Controller()
export class OriginalsController {
  constructor(private readonly originalsService: OriginalsService) {}

  @Implement(router.page)
  public page(@UserId() userId: string) {
    return implement(router.page).handler(({ input: { query } }) =>
      this.originalsService.page(userId, query),
    );
  }

  @Implement(router.games)
  public games(@UserId() userId: string) {
    return implement(router.games).handler(() =>
      this.originalsService.games(userId),
    );
  }

  @Implement(router.get)
  public get(@UserId() userId: string) {
    return implement(router.get).handler(
      async ({
        input: {
          params: { clipId },
        },
      }) => {
        const original = await this.originalsService.get(userId, clipId);
        if (!original) throw notFound(clipId);
        return original;
      },
    );
  }

  @Implement(router.url)
  public url(@UserId() userId: string) {
    return implement(router.url).handler(
      async ({
        input: {
          params: { clipId },
          query: { download },
        },
        errors,
      }) => {
        const url = await this.originalsService.url(userId, clipId, download);
        if (url === 'not_found') throw notFound(clipId);
        if (url === 'deleted') {
          throw errors.CONFLICT({
            message: `Original ${clipId} has been deleted`,
          });
        }
        return url;
      },
    );
  }

  @Implement(router.edit)
  public edit(@UserId() userId: string) {
    return implement(router.edit).handler(
      async ({
        input: {
          params: { clipId },
          body,
        },
        errors,
      }) => {
        const result = await this.originalsService.edit(userId, clipId, body);
        switch (result.kind) {
          case 'not_found':
            throw notFound(clipId);
          case 'refused':
            throw errors.CONFLICT({ message: result.message });
          case 'out_of_range':
            throw errors.BAD_REQUEST({ message: result.message });
          case 'ok':
            return result.original;
        }
      },
    );
  }

  @Implement(router.detect)
  public detect(@UserId() userId: string) {
    return implement(router.detect).handler(
      async ({
        input: {
          params: { clipId },
        },
        errors,
      }) => {
        const result = await this.originalsService.detect(userId, clipId);
        switch (result.kind) {
          case 'not_found':
            throw notFound(clipId);
          case 'refused':
            throw errors.CONFLICT({ message: result.message });
          case 'ok':
            return result.original;
        }
      },
    );
  }

  @Implement(router.delete)
  public delete(@UserId() userId: string) {
    return implement(router.delete).handler(
      async ({
        input: {
          params: { clipId },
        },
        errors,
      }) => {
        const result = await this.originalsService.delete(userId, clipId);
        if (result === 'not_found') throw notFound(clipId);
        if (result === 'busy') {
          throw errors.CONFLICT({
            message: `Original ${clipId} is in the pipeline, being auto detected or being cut; delete it once that's done`,
          });
        }
      },
    );
  }
}
