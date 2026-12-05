import { Controller, Logger, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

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

  @TsRestHandler(janktmRootRouter.search.messages)
  public messages(@UserId() userId: Id<'users'>) {
    return tsRestHandler(
      janktmRootRouter.search.messages,
      async ({ query: { q, mode, limit, context, channelId } }) => {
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
          return { status: 200, body: { hits } };
        } catch (error) {
          if (error instanceof EmbeddingTimeoutError) {
            this.logger.warn(`Search timed out: ${error.message}`);
            return {
              status: 503,
              body: { message: 'Search is busy right now. Try again shortly.' },
            };
          }
          throw error;
        }
      },
    );
  }

  @TsRestHandler(janktmRootRouter.search.images)
  public images(@UserId() userId: Id<'users'>) {
    return tsRestHandler(
      janktmRootRouter.search.images,
      async ({ query: { q, limit, context, channelId } }) => {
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
          return { status: 200, body: { hits } };
        } catch (error) {
          if (error instanceof EmbeddingTimeoutError) {
            this.logger.warn(`Image search timed out: ${error.message}`);
            return {
              status: 503,
              body: { message: 'Search is busy right now. Try again shortly.' },
            };
          }
          throw error;
        }
      },
    );
  }

  @TsRestHandler(janktmRootRouter.search.channels)
  public channels() {
    return tsRestHandler(janktmRootRouter.search.channels, async () => ({
      status: 200,
      body: { channels: await this.searchService.channels() },
    }));
  }
}
