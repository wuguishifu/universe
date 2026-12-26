import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { analyticsRootRouter } from '@platform/analytics-contracts';

import { TokenAuthGuard } from '../../auth/guards/token-auth.guard';

import { TrackingService } from './tracking.service';

@UseGuards(TokenAuthGuard('apiToken'))
@Controller()
export class TrackingController {
  constructor(private readonly trackingService: TrackingService) {}

  @Implement(analyticsRootRouter.tracking.trackEvent)
  public trackEvent() {
    return implement(analyticsRootRouter.tracking.trackEvent).handler(
      async ({ input: { body } }) => {
        await this.trackingService.trackEvent(body);
        return { status: 'ok' };
      },
    );
  }

  @Implement(analyticsRootRouter.tracking.trackEventBatch)
  public trackEventBatch() {
    return implement(analyticsRootRouter.tracking.trackEventBatch).handler(
      async ({ input: { body } }) => {
        await this.trackingService.trackEventBatch(body);
        return { status: 'ok' };
      },
    );
  }
}
