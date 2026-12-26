import { Module } from '@nestjs/common';

import { DescriptionsService } from './descriptions.service';

/** Queueing descriptions; the workers are DescriptionsWorkersModule's, so scripts don't run them. */
@Module({
  providers: [DescriptionsService],
  exports: [DescriptionsService],
})
export class DescriptionsModule {}
