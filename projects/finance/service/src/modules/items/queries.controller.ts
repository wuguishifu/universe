import { Controller, Logger, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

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

  @Implement(financeRootRouter.getOverview)
  public getOverview(@UserId() userId: Id<'users'>) {
    return implement(financeRootRouter.getOverview).handler(() =>
      respond(this.logger, 'getOverview', () => this.store.getOverview(userId)),
    );
  }

  @Implement(financeRootRouter.getTransactions)
  public getTransactions(@UserId() userId: Id<'users'>) {
    return implement(financeRootRouter.getTransactions).handler(
      ({ input: { query } }) =>
        respond(this.logger, 'getTransactions', () =>
          this.store.listTransactions(userId, query),
        ),
    );
  }

  @Implement(financeRootRouter.getSpending)
  public getSpending(@UserId() userId: Id<'users'>) {
    return implement(financeRootRouter.getSpending).handler(
      ({ input: { query } }) =>
        respond(this.logger, 'getSpending', () =>
          this.store.getSpending(userId, query),
        ),
    );
  }
}
