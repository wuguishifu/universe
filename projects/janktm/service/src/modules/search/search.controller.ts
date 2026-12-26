import { Controller, Logger, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import type { Id } from '@platform/convex-contracts';
import { EmbeddingTimeoutError } from '@platform/embeddings-client-nest';
import { janktmRootRouter } from '@projects/janktm-contracts';

import { SearchService } from './search.service';

/** For signed-in users with a `janktm` grant, unlike the admin routes' API token. */
@UseGuards(ConvexJwtGuard)
@Controller()
export class SearchController {
  private readonly logger = new Logger(SearchController.name);

  constructor(private readonly searchService: SearchService) {}

  @Implement(janktmRootRouter.search.messages)
  public messages(@UserId() userId: Id<'users'>) {
    return implement(janktmRootRouter.search.messages).handler(
      async ({
        input: {
          query: { q, mode, limit, context, channelId },
        },
        errors,
      }) => {
        const startedAt = Date.now();
        try {
          const { hits, cached } = await this.searchService.search({
            query: q,
            mode,
            limit,
            context,
            channelId,
          });
          // Not the query itself: what people search for stays out of the logs.
          this.logger.log(
            `${userId} searched: ${hits.length} hits in ${Date.now() - startedAt}ms${cached ? ' (cached)' : ''}`,
          );
          return { hits };
        } catch (error) {
          if (error instanceof EmbeddingTimeoutError) {
            this.logger.warn(`Search timed out: ${error.message}`);
            throw errors.SERVICE_UNAVAILABLE({
              message: 'Search is busy right now. Try again shortly.',
            });
          }
          throw error;
        }
      },
    );
  }

  @Implement(janktmRootRouter.search.images)
  public images(@UserId() userId: Id<'users'>) {
    return implement(janktmRootRouter.search.images).handler(
      async ({
        input: {
          query: { q, limit, context, channelId },
        },
        errors,
      }) => {
        const startedAt = Date.now();
        try {
          const { hits, cached } = await this.searchService.searchImages({
            query: q,
            limit,
            context,
            channelId,
          });
          // Not the query itself, as with messages.
          this.logger.log(
            `${userId} searched images: ${hits.length} hits in ${Date.now() - startedAt}ms${cached ? ' (cached)' : ''}`,
          );
          return { hits };
        } catch (error) {
          if (error instanceof EmbeddingTimeoutError) {
            this.logger.warn(`Image search timed out: ${error.message}`);
            throw errors.SERVICE_UNAVAILABLE({
              message: 'Search is busy right now. Try again shortly.',
            });
          }
          throw error;
        }
      },
    );
  }

  @Implement(janktmRootRouter.search.channels)
  public channels() {
    return implement(janktmRootRouter.search.channels).handler(async () => ({
      channels: await this.searchService.channels(),
    }));
  }
}
