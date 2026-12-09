import { Controller, UseGuards } from '@nestjs/common';
import { tsRestHandler, TsRestHandler } from '@ts-rest/nest';

import { ConvexJwtGuard, UserId } from '@libs/nest-convex-auth';
import { clipperRootRouter } from '@projects/clipper-contracts';

import { SettingsStore } from '../../store/settings.store';

const router = clipperRootRouter.settings;

/** The signed-in user's settings. */
@UseGuards(ConvexJwtGuard)
@Controller()
export class SettingsController {
  constructor(private readonly settings: SettingsStore) {}

  @TsRestHandler(router.get)
  public get(@UserId() userId: string) {
    return tsRestHandler(router.get, async () => ({
      status: 200,
      body: await this.settings.get(userId),
    }));
  }

  @TsRestHandler(router.update)
  public update(@UserId() userId: string) {
    return tsRestHandler(router.update, async ({ body }) => ({
      status: 200,
      body: await this.settings.update(userId, body),
    }));
  }
}
