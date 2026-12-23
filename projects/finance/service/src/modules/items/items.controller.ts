import { Controller, Logger, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import type { Id } from '@platform/convex-contracts';
import { financeRootRouter } from '@projects/finance-contracts';

import { FinanceStoreService } from '../store/finance-store.service';
import { SyncService } from '../sync/sync.service';

import { respond } from './items.errors';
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

  @TsRestHandler(financeRootRouter.getHistory)
  public getHistory(@UserId() userId: Id<'users'>) {
    return tsRestHandler(financeRootRouter.getHistory, () =>
      respond(this.logger, 'getHistory', async () => ({
        status: 200,
        body: await this.store.getHistory(userId),
      })),
    );
  }

  @TsRestHandler(financeRootRouter.createLinkToken)
  public createLinkToken(@UserId() userId: Id<'users'>) {
    return tsRestHandler(financeRootRouter.createLinkToken, ({ body }) =>
      respond(this.logger, 'createLinkToken', async () => ({
        status: 200,
        body: await this.itemsService.createLinkToken(userId, body.kind),
      })),
    );
  }

  @TsRestHandler(financeRootRouter.exchangePublicToken)
  public exchangePublicToken(@UserId() userId: Id<'users'>) {
    return tsRestHandler(financeRootRouter.exchangePublicToken, ({ body }) =>
      respond(this.logger, 'exchangePublicToken', async () => ({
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
        respond(this.logger, 'createUpdateLinkToken', async () => ({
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
        respond(this.logger, 'completeUpdate', async () => ({
          status: 200,
          body: await this.itemsService.reloadItem(userId, itemId),
        })),
    );
  }

  @TsRestHandler(financeRootRouter.removeItem)
  public removeItem(@UserId() userId: Id<'users'>) {
    return tsRestHandler(
      financeRootRouter.removeItem,
      ({ params: { itemId } }) =>
        respond(this.logger, 'removeItem', async () => {
          await this.itemsService.removeItem(userId, itemId);
          return { status: 200, body: { itemId } };
        }),
    );
  }

  @TsRestHandler(financeRootRouter.syncItems)
  public syncItems(@UserId() userId: Id<'users'>) {
    return tsRestHandler(financeRootRouter.syncItems, () =>
      respond(this.logger, 'syncItems', async () => ({
        status: 200,
        body: { items: await this.syncService.syncUser(userId) },
      })),
    );
  }
}
