import { Module } from '@nestjs/common';

import { EventsController, TopicsGuard } from './events.controller';

@Module({ controllers: [EventsController], providers: [TopicsGuard] })
export class EventsModule {}
