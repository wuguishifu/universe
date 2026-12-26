import {
  type CanActivate,
  Controller,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
  type MessageEvent,
  NotFoundException,
  Query,
  Sse,
  UseGuards,
} from '@nestjs/common';
import type { Observable } from 'rxjs';

import { LiveEventsService } from '@libs/live-events-nest';
import { ConvexJwtGuard, TokenExpiresAt } from '@libs/nest-convex-auth';
import { AlbumsService } from '@libs/photos-library-core';
import { MEMORIES_LIVE_TOPICS } from '@projects/memories-contracts';

/**
 * Lets a stream through only for topics its user may hear: their own uploads, and albums they can
 * see. A guard, so a refusal is a plain 403 or 404 before the stream opens.
 */
@Injectable()
export class TopicsGuard implements CanActivate {
  constructor(
    private readonly liveEvents: LiveEventsService,
    private readonly albums: AlbumsService,
  ) {}

  public async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{
      userId?: string;
      query?: { topics?: string };
    }>();
    const { userId } = request;
    if (!userId) return false;
    const refs = this.liveEvents.parse(
      MEMORIES_LIVE_TOPICS,
      request.query?.topics,
    );
    if (refs.some((ref) => ref.key === 'uploads' && ref.id !== userId)) {
      throw new ForbiddenException("Only your own uploads' events");
    }
    for (const ref of refs) {
      if (ref.key !== 'album' || !ref.id) continue;
      if (!(await this.albums.canSee(ref.id, userId))) {
        throw new NotFoundException(`No album ${ref.id}`);
      }
    }
    return true;
  }
}

/**
 * memories-web's live events (`MEMORIES_LIVE_TOPICS`), as Server-Sent Events: `?topics=` lists what
 * to hear about, e.g. `albums,album:<id>,uploads:<userId>`. A stream ends when the token it was
 * opened with expires, and the browser reconnects with a fresh one. The contract doesn't describe
 * streams, so this is a plain route.
 *
 * `albums` events carry the ID of the album that changed, whoever can see it: an ID alone shows
 * nothing, and the web app refetches its list, which is filtered.
 */
@UseGuards(ConvexJwtGuard, TopicsGuard)
@Controller()
export class EventsController {
  constructor(private readonly liveEvents: LiveEventsService) {}

  @Sse('api/events')
  public events(
    @TokenExpiresAt() expiresAt: number | undefined,
    @Query('topics') topics?: string,
  ): Observable<MessageEvent> {
    const refs = this.liveEvents.parse(MEMORIES_LIVE_TOPICS, topics);
    return this.liveEvents.stream(refs, { until: expiresAt });
  }
}
