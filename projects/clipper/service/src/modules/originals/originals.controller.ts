import { Controller, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { clipperRootRouter } from '@projects/clipper-contracts';

import { OriginalsService } from './originals.service';

const router = clipperRootRouter.originals;

const notFound = (clipId: string) =>
  ({ status: 404, body: { message: `No original ${clipId}` } }) as const;

/** The signed-in user's originals, and the editor that cuts one by hand. */
@UseGuards(ConvexJwtGuard)
@Controller()
export class OriginalsController {
  constructor(private readonly originalsService: OriginalsService) {}

  @TsRestHandler(router.page)
  public page(@UserId() userId: string) {
    return tsRestHandler(router.page, async ({ query }) => ({
      status: 200,
      body: await this.originalsService.page(userId, query),
    }));
  }

  @TsRestHandler(router.games)
  public games(@UserId() userId: string) {
    return tsRestHandler(router.games, async () => ({
      status: 200,
      body: await this.originalsService.games(userId),
    }));
  }

  @TsRestHandler(router.get)
  public get(@UserId() userId: string) {
    return tsRestHandler(router.get, async ({ params: { clipId } }) => {
      const original = await this.originalsService.get(userId, clipId);
      return original ? { status: 200, body: original } : notFound(clipId);
    });
  }

  @TsRestHandler(router.url)
  public url(@UserId() userId: string) {
    return tsRestHandler(
      router.url,
      async ({ params: { clipId }, query: { download } }) => {
        const url = await this.originalsService.url(userId, clipId, download);
        if (url === 'not_found') return notFound(clipId);
        if (url === 'deleted') {
          return {
            status: 409,
            body: { message: `Original ${clipId} has been deleted` },
          };
        }
        return { status: 200, body: url };
      },
    );
  }

  @TsRestHandler(router.edit)
  public edit(@UserId() userId: string) {
    return tsRestHandler(router.edit, async ({ params: { clipId }, body }) => {
      const result = await this.originalsService.edit(userId, clipId, body);
      switch (result.kind) {
        case 'not_found':
          return notFound(clipId);
        case 'refused':
          return { status: 409, body: { message: result.message } };
        case 'out_of_range':
          return { status: 400, body: { message: result.message } };
        case 'ok':
          return { status: 202, body: result.original };
      }
    });
  }

  @TsRestHandler(router.detect)
  public detect(@UserId() userId: string) {
    return tsRestHandler(router.detect, async ({ params: { clipId } }) => {
      const result = await this.originalsService.detect(userId, clipId);
      switch (result.kind) {
        case 'not_found':
          return notFound(clipId);
        case 'refused':
          return { status: 409, body: { message: result.message } };
        case 'ok':
          return { status: 202, body: result.original };
      }
    });
  }

  @TsRestHandler(router.delete)
  public delete(@UserId() userId: string) {
    return tsRestHandler(router.delete, async ({ params: { clipId } }) => {
      const result = await this.originalsService.delete(userId, clipId);
      if (result === 'not_found') return notFound(clipId);
      if (result === 'busy') {
        return {
          status: 409,
          body: {
            message: `Original ${clipId} is in the pipeline, being auto detected or being cut; delete it once that's done`,
          },
        };
      }
      return { status: 204, body: undefined };
    });
  }
}
