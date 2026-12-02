import { conversationProperties, toConversationRef } from './backfiller';
import { hasOwnMessages } from './channels';
import { type DiscordApi } from './discord-api';
import { type Conversation, type InsightsStore } from './insights-store';
import { type MessageIngestor } from './message-ingestor';
import { nextPageCursor } from './snowflakes';
import { type ThreadDiscovery } from './thread-discovery';
import {
  errorMessage,
  forEachConcurrently,
  type ScraperLogger,
  type TrackEvent,
} from './tracking';

const CATCH_UP_CONCURRENCY = 3;

export type CatchUpResult = {
  /** Conversations that failed to catch up; pass them as `only` to retry just those. */
  failedConversationIds: string[];
  /**
   * Listing a server's active threads failed, so threads with messages from while the bot was
   * offline may be missing: retry everything rather than `only` the failures.
   */
  threadListingFailed: boolean;
};

/**
 * Stores what was said while the bot was offline: for every indexed conversation, pages forward
 * from its newest stored message. Conversations with nothing stored yet are left to the backfill.
 * Threads created and archived entirely while offline aren't found (a backfill rescan finds them),
 * nor are messages deleted meanwhile.
 */
export class CatchUp {
  constructor(
    private readonly api: DiscordApi,
    private readonly store: InsightsStore,
    private readonly ingestor: MessageIngestor,
    private readonly threads: ThreadDiscovery,
    private readonly track: TrackEvent,
    private readonly logger: ScraperLogger,
  ) {}

  /**
   * @param sentBefore when the bot started listening: messages stored live are newer, so catching
   *   up starts from the newest one older than this rather than skipping what was said offline.
   * @param only retry just these conversations (an earlier run's `failedConversationIds`).
   */
  async run(
    sentBefore: Date,
    only?: ReadonlySet<string>,
  ): Promise<CatchUpResult> {
    const startedAt = Date.now();
    const channels = await this.store.listEnabled();

    // Threads that were active while the bot was offline, or got new messages, are active now.
    let threadListingFailed = false;
    const guildIds = new Set(channels.map((channel) => channel.containerId));
    for (const guildId of only ? [] : guildIds) {
      try {
        await this.threads.storeActiveThreads(
          guildId,
          channels.filter((channel) => channel.containerId === guildId),
        );
      } catch (error) {
        threadListingFailed = true;
        this.logger.warn(
          `[${guildId}] Couldn't list active threads: ${errorMessage(error)}`,
        );
      }
    }

    const conversations = [
      ...channels.filter((channel) => hasOwnMessages(channel.kind)),
      ...(await this.store.listThreads(
        channels.map((channel) => channel.sourceConversationId),
      )),
    ].filter(
      (conversation) => !only || only.has(conversation.sourceConversationId),
    );

    let messages = 0;
    const failedConversationIds: string[] = [];
    await forEachConcurrently(
      conversations,
      CATCH_UP_CONCURRENCY,
      async (conversation) => {
        try {
          messages += await this.catchUpConversation(conversation, sentBefore);
        } catch (error) {
          failedConversationIds.push(conversation.sourceConversationId);
          this.logger.warn(
            `${conversation.sourceConversationId}: catch-up failed: ${errorMessage(error)}`,
          );
        }
      },
    );

    const failed = failedConversationIds.length;
    const durationMs = Date.now() - startedAt;
    this.logger.log(
      `Caught up ${conversations.length} conversations: ${messages} messages (${failed} failed) in ${durationMs}ms`,
    );
    this.track({
      name: 'catchup-finished',
      properties: { retry: only !== undefined },
      extra: {
        conversations: conversations.length,
        failed,
        threadListingFailed,
        messages,
        durationMs,
      },
    });
    return { failedConversationIds, threadListingFailed };
  }

  private async catchUpConversation(
    conversation: Conversation,
    sentBefore: Date,
  ): Promise<number> {
    const id = conversation.sourceConversationId;
    let after = await this.store.newestMessageId(id, sentBefore);
    if (!after) return 0;

    const startedAt = Date.now();
    const ref = toConversationRef(conversation);
    let messages = 0;
    for (;;) {
      const page = await this.api.getMessages(id, { after });
      if (page.length === 0) break;
      messages += (await this.ingestor.ingest(page, ref)).length;
      const cursor = nextPageCursor(
        'forward',
        page.map((message) => message.id),
      );
      if (!cursor) break;
      after = cursor;
    }

    if (messages > 0) {
      this.track({
        name: 'catchup-conversation-finished',
        properties: conversationProperties(conversation),
        extra: { messages, durationMs: Date.now() - startedAt },
      });
    }
    return messages;
  }
}
