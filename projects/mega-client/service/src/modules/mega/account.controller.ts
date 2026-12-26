import { Controller } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { megaRootRouter } from '@projects/mega-client-contracts';

import { AccountService } from './account.service';
import { LiveService } from './live.service';

@Controller()
export class AccountController {
  constructor(
    private readonly accountService: AccountService,
    private readonly liveService: LiveService,
  ) {}

  @Implement(megaRootRouter.account.login)
  public login() {
    return implement(megaRootRouter.account.login).handler(
      ({ input: { body } }) =>
        this.liveService.afterChange(() => this.accountService.login(body)),
    );
  }

  @Implement(megaRootRouter.account.logout)
  public logout() {
    return implement(megaRootRouter.account.logout).handler(() =>
      this.liveService.afterChange(() => this.accountService.logout()),
    );
  }
}
