import { Module } from '@nestjs/common';

import { BullQueueModule } from '@libs/queue';

import {
  FORWARD_JOB_OPTIONS,
  WEBHOOKS_GATEWAY_QUEUE_CONFIG,
} from '../../config/queue';
import { RegistryModule } from '../registry/registry.module';

import { ForwardWebhookProcessor } from './forward-webhook.processor';
import { WebhooksController } from './webhooks.controller';
import { WebhooksService } from './webhooks.service';

@Module({
  imports: [
    RegistryModule,
    BullQueueModule.register(
      WEBHOOKS_GATEWAY_QUEUE_CONFIG,
      'forward',
      FORWARD_JOB_OPTIONS,
    ),
  ],
  controllers: [WebhooksController],
  providers: [WebhooksService, ForwardWebhookProcessor],
})
export class WebhooksModule {}
