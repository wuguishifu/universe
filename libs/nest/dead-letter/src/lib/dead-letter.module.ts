import { DynamicModule, Module } from '@nestjs/common';

import {
  DEAD_LETTER_CONFIG,
  type DeadLetterConfig,
} from './dead-letter.config';
import { DeadLetterService } from './dead-letter.service';

/**
 * Provides `DeadLetterService` app-wide. Needs the app's `UniverseDbModule`, and sends a
 * notification for each dead letter if the app also has `NotificationsClientModule`.
 */
@Module({})
export class DeadLetterModule {
  public static forRoot(config: DeadLetterConfig): DynamicModule {
    return {
      module: DeadLetterModule,
      global: true,
      providers: [
        { provide: DEAD_LETTER_CONFIG, useValue: config },
        DeadLetterService,
      ],
      exports: [DeadLetterService],
    };
  }
}
