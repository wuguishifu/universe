import { Controller, UseGuards } from '@nestjs/common';
import { Implement, implement } from '@orpc/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { clipperRootRouter } from '@projects/clipper-contracts';

import { SettingsStore } from '../../store/settings.store';

const router = clipperRootRouter.settings;

/** The signed-in user's settings. */
@UseGuards(ConvexJwtGuard)
@Controller()
export class SettingsController {
  constructor(private readonly settings: SettingsStore) {}

  @Implement(router.get)
  public get(@UserId() userId: string) {
    return implement(router.get).handler(() => this.settings.get(userId));
  }

  @Implement(router.update)
  public update(@UserId() userId: string) {
    return implement(router.update).handler(({ input: { body } }) =>
      this.settings.update(userId, body),
    );
  }
}
