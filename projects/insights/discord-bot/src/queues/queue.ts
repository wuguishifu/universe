import {
  type BullRootModuleOptions,
  type SharedBullConfigurationFactory,
} from '@nestjs/bullmq';
import { Injectable } from '@nestjs/common';

import { BullQueueModule, createBullRootOptions } from '@libs/queue';

import { EnvironmentService } from '../config/environment';

import {
  INSIGHTS_JOB_OPTIONS,
  INSIGHTS_QUEUE_CONFIG,
  INSIGHTS_QUEUE_PREFIX,
  type InsightsQueueKey,
} from './queue-config';

export const registerQueue = (queueKey: InsightsQueueKey) =>
  BullQueueModule.register(
    INSIGHTS_QUEUE_CONFIG,
    queueKey,
    INSIGHTS_JOB_OPTIONS[queueKey],
  );

@Injectable()
export class BullOptionsFactory implements SharedBullConfigurationFactory {
  constructor(private readonly environmentService: EnvironmentService) {}

  createSharedConfiguration(): BullRootModuleOptions {
    return createBullRootOptions(
      this.environmentService.environment.redisUrl,
      INSIGHTS_QUEUE_PREFIX,
    );
  }
}
