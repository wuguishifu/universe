import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  type MessageEvent,
  type OnModuleDestroy,
} from '@nestjs/common';
import { type Observable, Subject, takeUntil } from 'rxjs';

import {
  type LiveInput,
  LiveSubscriptionError,
  type LiveTopic,
  type LiveTopicMap,
  type LiveTopicRef,
  type ParsedLiveTopicRef,
  parseSubscription,
  topicChannel,
} from '@libs/live-events-core';

import { liveEventStream, type PublishedLiveEvent } from './live-event-stream';
import { LIVE_EVENTS_OPTIONS, type LiveEventsOptions } from './live-events';

/**
 * Publishes live events to the streams open on this instance, for topics defined with
 * `defineLiveTopics` from `@libs/live-events-core`. Events don't leave the process, so a service
 * running more than one instance would need them passed between instances first.
 *
 * Serve streams from an `@Sse` route (contracts don't describe them) behind the app's own auth:
 *
 *   @Sse('api/events')
 *   @UseGuards(SomeAuthGuard)
 *   events(@Query('topics') topics?: string) {
 *     return this.liveEvents.stream(this.liveEvents.parse(MY_TOPICS, topics));
 *   }
 *
 * The route decides what the caller may subscribe to: a topic for the caller's own things should
 * take its id from the caller, not from the query.
 */
@Injectable()
export class LiveEventsService implements OnModuleDestroy {
  private readonly logger = new Logger(LiveEventsService.name);
  private readonly events = new Subject<PublishedLiveEvent>();
  private readonly closed = new Subject<void>();

  constructor(
    @Inject(LIVE_EVENTS_OPTIONS) private readonly options: LiveEventsOptions,
  ) {}

  /**
   * Sends `data` to every stream subscribed to `target`. Publish after the change is committed, so
   * a client that refetches straight away sees it. A payload its schema refuses is logged and
   * dropped rather than thrown, so a publish never fails the work it reports on.
   */
  publish<T extends LiveTopic>(
    target: LiveTopicRef<T>,
    data: LiveInput<T>,
  ): void {
    const channel = topicChannel(target);
    const parsed = target.topic.schema.safeParse(data);
    if (!parsed.success) {
      this.logger.error(
        `Dropped a live event for ${channel}: ${parsed.error.message}`,
      );
      return;
    }
    this.events.next({ channel, data: parsed.data });
  }

  /**
   * The refs in a `topics` query parameter.
   *
   * @throws BadRequestException for one `parseSubscription` refuses.
   */
  parse<M extends LiveTopicMap>(
    topics: M,
    raw: string | undefined,
  ): ParsedLiveTopicRef<M>[] {
    try {
      return parseSubscription(topics, raw, {
        maxTopics: this.options.maxTopics,
      });
    } catch (error) {
      if (error instanceof LiveSubscriptionError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }
  }

  /** A stream of `refs`' events, for an `@Sse` route to return. See `liveEventStream`. */
  stream(
    refs: readonly LiveTopicRef[],
    { until }: { until?: Date | number } = {},
  ): Observable<MessageEvent> {
    return liveEventStream(this.events, refs.map(topicChannel), {
      pingIntervalMs: this.options.pingIntervalMs,
      until,
    }).pipe(takeUntil(this.closed));
  }

  /** Ends every open stream, so they don't hold the server open on shutdown. */
  onModuleDestroy(): void {
    this.closed.next();
    this.closed.complete();
    this.events.complete();
  }
}
