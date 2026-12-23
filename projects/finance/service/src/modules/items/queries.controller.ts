import { Controller, Logger, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import { UserId } from '@libs/nest-convex-auth';
import type { Id } from '@platform/convex-contracts';
import { financeRootRouter } from '@projects/finance-contracts';

import { TokenOrUserGuard } from '../auth/token-or-user.guard';
import { FinanceStoreService } from '../store/finance-store.service';

import { respond } from './items.errors';

/**
 * The routes another service can also call for a user, with API_TOKEN. Only add ones that read:
 * everything else is in ItemsController, which takes a user's own token and nothing else.
 */
@UseGuards(TokenOrUserGuard)
@Controller()
export class QueriesController {
  private readonly logger = new Logger(QueriesController.name);

  constructor(private readonly store: FinanceStoreService) {}

  @TsRestHandler(financeRootRouter.getOverview)
  public getOverview(@UserId() userId: Id<'users'>) {
    return tsRestHandler(financeRootRouter.getOverview, () =>
      respond(this.logger, 'getOverview', async () => ({
        status: 200,
        body: await this.store.getOverview(userId),
      })),
    );
  }

  @TsRestHandler(financeRootRouter.getTransactions)
  public getTransactions(@UserId() userId: Id<'users'>) {
    return tsRestHandler(financeRootRouter.getTransactions, ({ query }) =>
      respond(this.logger, 'getTransactions', async () => ({
        status: 200,
        body: await this.store.listTransactions(userId, query),
      })),
    );
  }

  @TsRestHandler(financeRootRouter.getSpending)
  public getSpending(@UserId() userId: Id<'users'>) {
    return tsRestHandler(financeRootRouter.getSpending, ({ query }) =>
      respond(this.logger, 'getSpending', async () => ({
        status: 200,
        body: await this.store.getSpending(userId, query),
      })),
    );
  }
}
