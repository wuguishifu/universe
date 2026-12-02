import { type AuthorsRefresher } from './authors-refresher';
import { hasOwnMessages } from './channels';
import { type DiscordApi } from './discord-api';
import { type Conversation, type InsightsStore } from './insights-store';
import { type MessageIngestor } from './message-ingestor';
import { type ConversationRef } from './messages';
import { nextPageCursor, oldestSnowflake } from './snowflakes';
import { type ThreadDiscovery } from './thread-discovery';
import {
  errorMessage,
  forEachConcurrently,
  type ScraperLogger,
  type TrackEvent,
} from './tracking';

export type BackfillOptions = {
  /** Only these channels or forums (which must be enabled). Defaults to every enabled one. */
  channelIds?: string[];
  /**
   * Page through all of history again, even where a backfill finished, to pick up edits and newly
   * stored message types. Stored messages are updated, never deleted.
   */
  rescan?: boolean;
  /** Conversations paged at once. */
  concurrency?: number;
};

export type BackfillSummary = {
  conversations: number;
  failed: number;
  messages: number;
  durationMs: number;
};

export const DEFAULT_BACKFILL_CONCURRENCY = 3;

/**
 * Stores the history of enabled channels and forums (with their threads), paging backwards from
 * the newest message. Progress is saved after every page, so running it again resumes, and storing
 * a message twice only updates it. Embedding is left to the bot's sweep.
 */
export class Backfiller {
  constructor(
    private readonly api: DiscordApi,
    private readonly store: InsightsStore,
    private readonly ingestor: MessageIngestor,
    private readonly authors: AuthorsRefresher,
    private readonly threads: ThreadDiscovery,
    private readonly track: TrackEvent,
    private readonly logger: ScraperLogger,
  ) {}

  async run({
    channelIds,
    rescan = false,
    concurrency = DEFAULT_BACKFILL_CONCURRENCY,
  }: BackfillOptions = {}): Promise<BackfillSummary> {
    const startedAt = Date.now();
    const channels = await this.channelsToBackfill(channelIds);

    // Names first, so mentions and authors resolve as the messages are stored.
    const guildIds = [
      ...new Set(channels.map((channel) => channel.containerId)),
    ];
    for (const guildId of guildIds) {
      await this.authors.refresh(guildId);
    }

    const conversations: Conversation[] = [];
    for (const guildId of guildIds) {
      const parents = channels.filter(
        (channel) => channel.containerId === guildId,
      );
      await this.threads.storeActiveThreads(guildId, parents);
      for (const parent of parents) {
        await this.threads.storeArchivedThreads(parent);
      }
      for (const parent of parents) {
        if (hasOwnMessages(parent.kind)) conversations.push(parent);
      }
      const parentIds = parents.map((parent) => parent.sourceConversationId);
      conversations.push(...(await this.store.listThreads(parentIds)));
    }

    let messages = 0;
    let failed = 0;
    await forEachConcurrently(
      conversations,
      concurrency,
      async (conversation) => {
        try {
          messages += await this.backfillConversation(conversation, rescan);
        } catch (error) {
          failed++;
          this.logger.error(
            `${label(conversation)}: backfill failed: ${errorMessage(error)}`,
          );
          this.track({
            name: 'backfill_conversation-failed',
            properties: conversationProperties(conversation),
            extra: { error: errorMessage(error) },
          });
        }
      },
    );

    return {
      conversations: conversations.length,
      failed,
      messages,
      durationMs: Date.now() - startedAt,
    };
  }

  private async channelsToBackfill(
    channelIds: string[] | undefined,
  ): Promise<Conversation[]> {
    const enabled = await this.store.listEnabled();
    if (!channelIds?.length) return enabled;
    const byId = new Map(
      enabled.map((channel) => [channel.sourceConversationId, channel]),
    );
    return channelIds.map((id) => {
      const channel = byId.get(id);
      if (!channel) {
        throw new Error(
          `Channel ${id} isn't enabled; add it with the channels script first`,
        );
      }
      return channel;
    });
  }

  /** Returns how many messages it stored. */
  private async backfillConversation(
    conversation: Conversation,
    rescan: boolean,
  ): Promise<number> {
    if (conversation.backfillCompletedAt && !rescan) return 0;

    const startedAt = Date.now();
    const id = conversation.sourceConversationId;
    const ref = toConversationRef(conversation);
    let before = rescan
      ? undefined
      : (conversation.backfillBeforeId ?? undefined);
    let pages = 0;
    let messages = 0;

    for (;;) {
      const page = await this.api.getMessages(
        id,
        before ? { before } : undefined,
      );
      if (page.length === 0) {
        // Not marked complete if it's only empty because the bot can't read it.
        if (pages === 0) await this.assertHistoryReadable(conversation);
        break;
      }
      const stored = await this.ingestor.ingest(page, ref);
      pages++;
      messages += stored.length;

      const ids = page.map((message) => message.id);
      const oldest = oldestSnowflake(ids);
      // A rescan leaves the finished backfill's cursor alone.
      if (!rescan && oldest) await this.store.setBackfillCursor(id, oldest);
      const cursor = nextPageCursor('backward', ids);
      if (!cursor) break;
      before = cursor;
    }
    await this.store.completeBackfill(id);

    const durationMs = Date.now() - startedAt;
    this.logger.log(
      `${label(conversation)}: stored ${messages} messages in ${pages} pages (${durationMs}ms)`,
    );
    this.track({
      name: 'backfill_conversation-finished',
      properties: { ...conversationProperties(conversation), rescan },
      extra: { messages, pages, durationMs },
    });
    return messages;
  }

  private async assertHistoryReadable(conversation: Conversation) {
    const access = await this.api.checkHistoryAccess(
      conversation.sourceConversationId,
    );
    if (access === 'denied') {
      throw new Error(
        `Discord returned no messages, but the bot can't read this channel's history: allow Read Message History for it in the channel (a channel's own permissions can deny what the bot's role allows)`,
      );
    }
  }
}

export function toConversationRef(conversation: Conversation): ConversationRef {
  return {
    containerId: conversation.containerId,
    conversationId: conversation.sourceConversationId,
    parentConversationId: conversation.parentConversationId,
  };
}

export function conversationProperties(conversation: Conversation) {
  return {
    guildId: conversation.containerId,
    conversationId: conversation.sourceConversationId,
    kind: conversation.kind,
  };
}

function label(conversation: Conversation): string {
  return `[${conversation.containerId}] #${conversation.name} (${conversation.sourceConversationId})`;
}
