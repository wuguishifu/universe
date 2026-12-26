import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { memoriesRootRouter } from '@projects/memories-contracts';

import { ThreadsService } from './threads.service';

const router = memoriesRootRouter.threads;

/** Each signed-in user's threads, with a `memories` grant, for them alone. */
@UseGuards(ConvexJwtGuard)
@Controller()
export class ThreadsController {
  constructor(private readonly threads: ThreadsService) {}

  @Implement(router.list)
  public list(@UserId() userId: string) {
    return implement(router.list).handler(({ input: { query } }) =>
      this.threads.list(query, userId),
    );
  }

  @Implement(router.create)
  public create(@UserId() userId: string) {
    return implement(router.create).handler(({ input: { body } }) =>
      this.threads.create(body, userId),
    );
  }

  @Implement(router.get)
  public get(@UserId() userId: string) {
    return implement(router.get).handler(
      ({
        input: {
          params: { threadId },
        },
      }) => this.threads.get(threadId, userId),
    );
  }

  @Implement(router.update)
  public update(@UserId() userId: string) {
    return implement(router.update).handler(
      ({
        input: {
          params: { threadId },
          body,
        },
      }) => this.threads.update(threadId, body, userId),
    );
  }

  @Implement(router.delete)
  public delete(@UserId() userId: string) {
    return implement(router.delete).handler(
      async ({
        input: {
          params: { threadId },
        },
      }) => {
        await this.threads.delete(threadId, userId);
      },
    );
  }

  @Implement(router.addItems)
  public addItems(@UserId() userId: string) {
    return implement(router.addItems).handler(
      ({
        input: {
          params: { threadId },
          body: { items },
        },
      }) => this.threads.addItems(threadId, items, userId),
    );
  }

  @Implement(router.removeItems)
  public removeItems(@UserId() userId: string) {
    return implement(router.removeItems).handler(
      ({
        input: {
          params: { threadId },
          body: { itemIds },
        },
      }) => this.threads.removeItems(threadId, itemIds, userId),
    );
  }

  @Implement(router.arrangeItems)
  public arrangeItems(@UserId() userId: string) {
    return implement(router.arrangeItems).handler(
      ({
        input: {
          params: { threadId },
          body,
        },
      }) => this.threads.arrangeItems(threadId, body, userId),
    );
  }
}
