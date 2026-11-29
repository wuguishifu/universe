import { DynamicModule, Module } from '@nestjs/common';

import { BullFlowModule } from '@libs/queue';

import { BackupsClient } from './backups-client.service';

/**
 * Provides `BackupsClient` app-wide, for queueing backups as BullMQ flows. Also provides
 * `FlowClient`.
 *
 * Needs the app's `BullRootModule`: the flow producer reuses its Redis connection (flows only work
 * when every queue in them is on the same Redis) and its prefix for the app's own parent jobs.
 */
@Module({})
export class BackupsClientModule {
  public static forRoot(): DynamicModule {
    return {
      module: BackupsClientModule,
      global: true,
      imports: [BullFlowModule.forRoot()],
      providers: [BackupsClient],
      exports: [BackupsClient],
    };
  }
}
