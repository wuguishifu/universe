import {
  Controller,
  ForbiddenException,
  type MessageEvent,
  Query,
  Sse,
  UseGuards,
} from '@nestjs/common';
import type { Observable } from 'rxjs';

import { LiveEventsService } from '@libs/live-events-nest';
import { ConvexJwtGuard, TokenExpiresAt, UserId } from '@libs/nest-convex-auth';
import { JANKTM_LIVE_TOPICS } from '@projects/janktm-contracts';

/**
 * janktm-web's live events (`JANKTM_LIVE_TOPICS`), as Server-Sent Events: `?topics=` lists what to
 * hear about, e.g. `albums,album:<id>,uploads:<userId>`. A stream ends when the token it was opened
 * with expires, and the browser reconnects with a fresh one. The contract doesn't describe
 * streams, so this is a plain route.
 */
@UseGuards(ConvexJwtGuard)
@Controller()
export class EventsController {
  constructor(private readonly liveEvents: LiveEventsService) {}

  @Sse('api/events')
  public events(
    @UserId() userId: string,
    @TokenExpiresAt() expiresAt: number | undefined,
    @Query('topics') topics?: string,
  ): Observable<MessageEvent> {
    const refs = this.liveEvents.parse(JANKTM_LIVE_TOPICS, topics);
    // Everyone with the grant sees every album, but uploads are their uploader's.
    if (refs.some((ref) => ref.key === 'uploads' && ref.id !== userId)) {
      throw new ForbiddenException("Only your own uploads' events");
    }
    return this.liveEvents.stream(refs, { until: expiresAt });
  }
}
