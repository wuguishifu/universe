import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { notificationsRootRouter } from '@platform/notifications-contracts';

import { TokenAuthGuard } from '../../auth/guards/token-auth.guard';

import { NotificationsService } from './notifications.service';

/** For callers outside the cluster, which can't reach Redis. Ends up on the same queue. */
@UseGuards(TokenAuthGuard('apiToken'))
@Controller()
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Implement(notificationsRootRouter.notifications.send)
  public send() {
    return implement(notificationsRootRouter.notifications.send).handler(
      async ({
        input: {
          body: { idempotencyKey, ...data },
        },
      }) => ({
        jobId: await this.notificationsService.enqueue(data, idempotencyKey),
      }),
    );
  }
}
