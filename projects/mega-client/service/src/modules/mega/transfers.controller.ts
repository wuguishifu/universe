import { Controller } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { megaRootRouter } from '@projects/mega-client-contracts';

import { LiveService } from './live.service';
import { TransfersService } from './transfers.service';

@Controller()
export class TransfersController {
  constructor(
    private readonly transfersService: TransfersService,
    private readonly liveService: LiveService,
  ) {}

  @Implement(megaRootRouter.transfers.queue)
  public queue() {
    return implement(megaRootRouter.transfers.queue).handler(
      ({
        input: {
          body: { urls },
        },
      }) =>
        this.liveService.afterChange(() => this.transfersService.queue(urls)),
    );
  }

  @Implement(megaRootRouter.transfers.pause)
  public pause() {
    return implement(megaRootRouter.transfers.pause).handler(
      ({
        input: {
          params: { tag },
        },
      }) =>
        this.liveService.afterChange(() => this.transfersService.pause(tag)),
    );
  }

  @Implement(megaRootRouter.transfers.resume)
  public resume() {
    return implement(megaRootRouter.transfers.resume).handler(
      ({
        input: {
          params: { tag },
        },
      }) =>
        this.liveService.afterChange(() => this.transfersService.resume(tag)),
    );
  }

  @Implement(megaRootRouter.transfers.cancel)
  public cancel() {
    return implement(megaRootRouter.transfers.cancel).handler(
      ({
        input: {
          params: { tag },
        },
      }) =>
        this.liveService.afterChange(() => this.transfersService.cancel(tag)),
    );
  }

  @Implement(megaRootRouter.transfers.pauseAll)
  public pauseAll() {
    return implement(megaRootRouter.transfers.pauseAll).handler(() =>
      this.liveService.afterChange(() => this.transfersService.pauseAll()),
    );
  }

  @Implement(megaRootRouter.transfers.resumeAll)
  public resumeAll() {
    return implement(megaRootRouter.transfers.resumeAll).handler(() =>
      this.liveService.afterChange(() => this.transfersService.resumeAll()),
    );
  }

  @Implement(megaRootRouter.transfers.cancelAll)
  public cancelAll() {
    return implement(megaRootRouter.transfers.cancelAll).handler(() =>
      this.liveService.afterChange(() => this.transfersService.cancelAll()),
    );
  }
}
