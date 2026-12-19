import { Controller, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { memoriesRootRouter } from '@projects/memories-contracts';

import { ThreadsService } from './threads.service';

const router = memoriesRootRouter.threads;

/** Each signed-in user's threads, with a `memories` grant, for them alone. */
@UseGuards(ConvexJwtGuard)
@Controller()
export class ThreadsController {
  constructor(private readonly threads: ThreadsService) {}

  @TsRestHandler(router.list)
  public list(@UserId() userId: string) {
    return tsRestHandler(router.list, async ({ query }) => ({
      status: 200,
      body: await this.threads.list(query, userId),
    }));
  }

  @TsRestHandler(router.create)
  public create(@UserId() userId: string) {
    return tsRestHandler(router.create, async ({ body }) => ({
      status: 201,
      body: await this.threads.create(body, userId),
    }));
  }

  @TsRestHandler(router.get)
  public get(@UserId() userId: string) {
    return tsRestHandler(router.get, async ({ params: { threadId } }) => ({
      status: 200,
      body: await this.threads.get(threadId, userId),
    }));
  }

  @TsRestHandler(router.update)
  public update(@UserId() userId: string) {
    return tsRestHandler(
      router.update,
      async ({ params: { threadId }, body }) => ({
        status: 200,
        body: await this.threads.update(threadId, body, userId),
      }),
    );
  }

  @TsRestHandler(router.delete)
  public delete(@UserId() userId: string) {
    return tsRestHandler(router.delete, async ({ params: { threadId } }) => {
      await this.threads.delete(threadId, userId);
      return { status: 204, body: undefined };
    });
  }

  @TsRestHandler(router.addItems)
  public addItems(@UserId() userId: string) {
    return tsRestHandler(
      router.addItems,
      async ({ params: { threadId }, body: { items } }) => ({
        status: 200,
        body: await this.threads.addItems(threadId, items, userId),
      }),
    );
  }

  @TsRestHandler(router.removeItems)
  public removeItems(@UserId() userId: string) {
    return tsRestHandler(
      router.removeItems,
      async ({ params: { threadId }, body: { itemIds } }) => ({
        status: 200,
        body: await this.threads.removeItems(threadId, itemIds, userId),
      }),
    );
  }

  @TsRestHandler(router.arrangeItems)
  public arrangeItems(@UserId() userId: string) {
    return tsRestHandler(
      router.arrangeItems,
      async ({ params: { threadId }, body }) => ({
        status: 200,
        body: await this.threads.arrangeItems(threadId, body, userId),
      }),
    );
  }
}
