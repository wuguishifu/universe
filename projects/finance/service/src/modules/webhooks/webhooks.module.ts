import { Module } from '@nestjs/common';

import { ItemsModule } from '../items/items.module';
import { SyncModule } from '../sync/sync.module';

import { PlaidWebhooksController } from './plaid-webhooks.controller';
import { PlaidWebhooksService } from './plaid-webhooks.service';

@Module({
  imports: [ItemsModule, SyncModule],
  controllers: [PlaidWebhooksController],
  providers: [PlaidWebhooksService],
})
export class WebhooksModule {}
