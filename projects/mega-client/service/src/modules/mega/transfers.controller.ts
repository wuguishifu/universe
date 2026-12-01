import { Controller } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import { megaRootRouter } from '@projects/mega-client-contracts';

import { LiveService } from './live.service';
import { TransfersService } from './transfers.service';

@Controller()
export class TransfersController {
  constructor(
    private readonly transfersService: TransfersService,
    private readonly liveService: LiveService,
  ) {}

  @TsRestHandler(megaRootRouter.transfers.queue)
  public queue() {
    return tsRestHandler(megaRootRouter.transfers.queue, ({ body: { urls } }) =>
      this.liveService.afterChange(() => this.transfersService.queue(urls)),
    );
  }

  @TsRestHandler(megaRootRouter.transfers.pause)
  public pause() {
    return tsRestHandler(
      megaRootRouter.transfers.pause,
      ({ params: { tag } }) =>
        this.liveService.afterChange(() => this.transfersService.pause(tag)),
    );
  }

  @TsRestHandler(megaRootRouter.transfers.resume)
  public resume() {
    return tsRestHandler(
      megaRootRouter.transfers.resume,
      ({ params: { tag } }) =>
        this.liveService.afterChange(() => this.transfersService.resume(tag)),
    );
  }

  @TsRestHandler(megaRootRouter.transfers.cancel)
  public cancel() {
    return tsRestHandler(
      megaRootRouter.transfers.cancel,
      ({ params: { tag } }) =>
        this.liveService.afterChange(() => this.transfersService.cancel(tag)),
    );
  }

  @TsRestHandler(megaRootRouter.transfers.pauseAll)
  public pauseAll() {
    return tsRestHandler(megaRootRouter.transfers.pauseAll, () =>
      this.liveService.afterChange(() => this.transfersService.pauseAll()),
    );
  }

  @TsRestHandler(megaRootRouter.transfers.resumeAll)
  public resumeAll() {
    return tsRestHandler(megaRootRouter.transfers.resumeAll, () =>
      this.liveService.afterChange(() => this.transfersService.resumeAll()),
    );
  }

  @TsRestHandler(megaRootRouter.transfers.cancelAll)
  public cancelAll() {
    return tsRestHandler(megaRootRouter.transfers.cancelAll, () =>
      this.liveService.afterChange(() => this.transfersService.cancelAll()),
    );
  }
}
