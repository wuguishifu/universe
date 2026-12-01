import { Controller, Logger, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import type { Id } from '@platform/convex-contracts';
import { financeRootRouter } from '@projects/finance-contracts';

import { ConvexJwtGuard, UserId } from '../../auth/convex-jwt.guard';
import { formatPlaidError } from '../plaid/plaid.service';
import { FinanceStoreService } from '../store/finance-store.service';
import { SyncService } from '../sync/sync.service';

import { toItemsError } from './items.errors';
import { ItemsService } from './items.service';

@UseGuards(ConvexJwtGuard)
@Controller()
export class ItemsController {
  private readonly logger = new Logger(ItemsController.name);

  constructor(
    private readonly itemsService: ItemsService,
    private readonly syncService: SyncService,
    private readonly store: FinanceStoreService,
  ) {}

  @TsRestHandler(financeRootRouter.getOverview)
  public getOverview(@UserId() userId: Id<'users'>) {
    return tsRestHandler(financeRootRouter.getOverview, () =>
      this.respond('getOverview', async () => ({
        status: 200,
        body: await this.store.getOverview(userId),
      })),
    );
  }

  @TsRestHandler(financeRootRouter.getTransactions)
  public getTransactions(@UserId() userId: Id<'users'>) {
    return tsRestHandler(financeRootRouter.getTransactions, ({ query }) =>
      this.respond('getTransactions', async () => ({
        status: 200,
        body: await this.store.listTransactions(userId, query),
      })),
    );
  }

  @TsRestHandler(financeRootRouter.getHistory)
  public getHistory(@UserId() userId: Id<'users'>) {
    return tsRestHandler(financeRootRouter.getHistory, () =>
      this.respond('getHistory', async () => ({
        status: 200,
        body: await this.store.getHistory(userId),
      })),
    );
  }

  @TsRestHandler(financeRootRouter.createLinkToken)
  public createLinkToken(@UserId() userId: Id<'users'>) {
    return tsRestHandler(financeRootRouter.createLinkToken, ({ body }) =>
      this.respond('createLinkToken', async () => ({
        status: 200,
        body: await this.itemsService.createLinkToken(userId, body.kind),
      })),
    );
  }

  @TsRestHandler(financeRootRouter.exchangePublicToken)
  public exchangePublicToken(@UserId() userId: Id<'users'>) {
    return tsRestHandler(financeRootRouter.exchangePublicToken, ({ body }) =>
      this.respond('exchangePublicToken', async () => ({
        status: 201,
        body: await this.itemsService.exchangePublicToken(
          userId,
          body.publicToken,
          body.kind,
        ),
      })),
    );
  }

  @TsRestHandler(financeRootRouter.createUpdateLinkToken)
  public createUpdateLinkToken(@UserId() userId: Id<'users'>) {
    return tsRestHandler(
      financeRootRouter.createUpdateLinkToken,
      ({ params: { itemId }, body }) =>
        this.respond('createUpdateLinkToken', async () => ({
          status: 200,
          body: await this.itemsService.createUpdateLinkToken(
            userId,
            itemId,
            body.accountSelection,
          ),
        })),
    );
  }

  @TsRestHandler(financeRootRouter.completeUpdate)
  public completeUpdate(@UserId() userId: Id<'users'>) {
    return tsRestHandler(
      financeRootRouter.completeUpdate,
      ({ params: { itemId } }) =>
        this.respond('completeUpdate', async () => ({
          status: 200,
          body: await this.itemsService.completeUpdate(userId, itemId),
        })),
    );
  }

  @TsRestHandler(financeRootRouter.removeItem)
  public removeItem(@UserId() userId: Id<'users'>) {
    return tsRestHandler(
      financeRootRouter.removeItem,
      ({ params: { itemId } }) =>
        this.respond('removeItem', async () => {
          await this.itemsService.removeItem(userId, itemId);
          return { status: 200, body: { itemId } };
        }),
    );
  }

  @TsRestHandler(financeRootRouter.syncItems)
  public syncItems(@UserId() userId: Id<'users'>) {
    return tsRestHandler(financeRootRouter.syncItems, () =>
      this.respond('syncItems', async () => ({
        status: 200,
        body: { items: await this.syncService.syncUser(userId) },
      })),
    );
  }

  /** Runs `handler`, turning expected store and Plaid errors into responses. */
  private async respond<T>(route: string, handler: () => Promise<T>) {
    try {
      return await handler();
    } catch (error) {
      // Never the error itself: a Plaid error carries the request's headers, secret included.
      this.logger.error(`${route} failed: ${formatPlaidError(error)}`);
      return toItemsError(error).toResponse();
    }
  }
}
