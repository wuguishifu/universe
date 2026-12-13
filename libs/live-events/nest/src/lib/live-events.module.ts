import { type DynamicModule, Module } from '@nestjs/common';

import { LIVE_EVENTS_OPTIONS, type LiveEventsOptions } from './live-events';
import { LiveEventsService } from './live-events.service';

@Module({})
export class LiveEventsModule {
  public static forRoot(options: LiveEventsOptions = {}): DynamicModule {
    return {
      module: LiveEventsModule,
      global: true,
      providers: [
        { provide: LIVE_EVENTS_OPTIONS, useValue: options },
        LiveEventsService,
      ],
      exports: [LiveEventsService],
    };
  }
}
