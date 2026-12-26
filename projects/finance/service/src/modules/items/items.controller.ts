import { Controller, Logger, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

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

  @Implement(financeRootRouter.getHistory)
  public getHistory(@UserId() userId: Id<'users'>) {
    return implement(financeRootRouter.getHistory).handler(() =>
      respond(this.logger, 'getHistory', () => this.store.getHistory(userId)),
    );
  }

  @Implement(financeRootRouter.createLinkToken)
  public createLinkToken(@UserId() userId: Id<'users'>) {
    return implement(financeRootRouter.createLinkToken).handler(
      ({ input: { body } }) =>
        respond(this.logger, 'createLinkToken', () =>
          this.itemsService.createLinkToken(userId, body.kind),
        ),
    );
  }

  @Implement(financeRootRouter.exchangePublicToken)
  public exchangePublicToken(@UserId() userId: Id<'users'>) {
    return implement(financeRootRouter.exchangePublicToken).handler(
      ({ input: { body } }) =>
        respond(this.logger, 'exchangePublicToken', () =>
          this.itemsService.exchangePublicToken(
            userId,
            body.publicToken,
            body.kind,
          ),
        ),
    );
  }

  @Implement(financeRootRouter.createUpdateLinkToken)
  public createUpdateLinkToken(@UserId() userId: Id<'users'>) {
    return implement(financeRootRouter.createUpdateLinkToken).handler(
      ({
        input: {
          params: { itemId },
          body,
        },
      }) =>
        respond(this.logger, 'createUpdateLinkToken', () =>
          this.itemsService.createUpdateLinkToken(
            userId,
            itemId,
            body.accountSelection,
          ),
        ),
    );
  }

  @Implement(financeRootRouter.completeUpdate)
  public completeUpdate(@UserId() userId: Id<'users'>) {
    return implement(financeRootRouter.completeUpdate).handler(
      ({
        input: {
          params: { itemId },
        },
      }) =>
        respond(this.logger, 'completeUpdate', () =>
          this.itemsService.reloadItem(userId, itemId),
        ),
    );
  }

  @Implement(financeRootRouter.removeItem)
  public removeItem(@UserId() userId: Id<'users'>) {
    return implement(financeRootRouter.removeItem).handler(
      ({
        input: {
          params: { itemId },
        },
      }) =>
        respond(this.logger, 'removeItem', async () => {
          await this.itemsService.removeItem(userId, itemId);
          return { itemId };
        }),
    );
  }

  @Implement(financeRootRouter.syncItems)
  public syncItems(@UserId() userId: Id<'users'>) {
    return implement(financeRootRouter.syncItems).handler(() =>
      respond(this.logger, 'syncItems', async () => ({
        items: await this.syncService.syncUser(userId),
      })),
    );
  }
}
