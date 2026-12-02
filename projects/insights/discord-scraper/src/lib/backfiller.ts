import { type AuthorsRefresher } from './authors-refresher';
import { hasOwnMessages } from './channels';
import { type DiscordApi } from './discord-api';
import { type Conversation, type InsightsStore } from './insights-store';
import { type MessageIngestor } from './message-ingestor';
import { type ConversationRef } from './messages';
import { nextPageCursor, oldestSnowflake, snowflakeDate } from './snowflakes';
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
  /** Conversations left alone because an earlier backfill finished them (never on a rescan). */
  skipped: number;
  failed: number;
  messages: number;
  durationMs: number;
};

export const DEFAULT_BACKFILL_CONCURRENCY = 3;

/** How often a conversation still being paged logs how far back it has got. */
const PROGRESS_LOG_INTERVAL_MS = 15_000;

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
    this.logger.log(
      `Refreshing members of ${guildIds.length} servers for ${channels.length} channels`,
    );
    for (const guildId of guildIds) {
      await this.authors.refresh(guildId);
    }

    const conversations: Conversation[] = [];
    for (const guildId of guildIds) {
      const parents = channels.filter(
        (channel) => channel.containerId === guildId,
      );
      const active = await this.threads.storeActiveThreads(guildId, parents);
      this.logger.log(`[${guildId}] Found ${active.length} active threads`);
      for (const parent of parents) {
        const archived = await this.threads.storeArchivedThreads(parent);
        this.logger.log(
          `${label(parent)}: found ${archived.length} archived threads`,
        );
      }
      for (const parent of parents) {
        if (hasOwnMessages(parent.kind)) conversations.push(parent);
      }
      const parentIds = parents.map((parent) => parent.sourceConversationId);
      conversations.push(...(await this.store.listThreads(parentIds)));
    }

    const pending = rescan
      ? conversations
      : conversations.filter(
          (conversation) => !conversation.backfillCompletedAt,
        );
    const skipped = conversations.length - pending.length;
    this.logger.log(
      `Backfilling ${pending.length} conversations` +
        (skipped ? ` (skipping ${skipped} already finished)` : '') +
        `, ${concurrency} at a time`,
    );

    let started = 0;
    let done = 0;
    let messages = 0;
    let failed = 0;
    const progress = () =>
      `${done}/${pending.length} done, ${messages} messages so far`;
    await forEachConcurrently(pending, concurrency, async (conversation) => {
      started++;
      try {
        const stored = await this.backfillConversation(
          conversation,
          rescan,
          `${started}/${pending.length}`,
        );
        messages += stored.messages;
        done++;
        this.logger.log(
          `${label(conversation)}: stored ${stored.messages} messages in ${stored.pages} pages (${formatDuration(stored.durationMs)}); ${progress()}`,
        );
      } catch (error) {
        failed++;
        done++;
        this.logger.error(
          `${label(conversation)}: backfill failed: ${errorMessage(error)}; ${progress()}`,
        );
        this.track({
          name: 'backfill_conversation-failed',
          properties: conversationProperties(conversation),
          extra: { error: errorMessage(error) },
        });
      }
    });

    return {
      conversations: conversations.length,
      skipped,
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

  private async backfillConversation(
    conversation: Conversation,
    rescan: boolean,
    position: string,
  ): Promise<{ messages: number; pages: number; durationMs: number }> {
    const startedAt = Date.now();
    const id = conversation.sourceConversationId;
    const ref = toConversationRef(conversation);
    let before = rescan
      ? undefined
      : (conversation.backfillBeforeId ?? undefined);
    let pages = 0;
    let messages = 0;
    let loggedAt = startedAt;

    this.logger.log(
      `${label(conversation)}: starting (${position})` +
        (before ? `, resuming from ${formatDate(snowflakeDate(before))}` : ''),
    );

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

      if (Date.now() - loggedAt >= PROGRESS_LOG_INTERVAL_MS) {
        loggedAt = Date.now();
        this.logger.log(
          `${label(conversation)}: ${messages} messages so far, back to ${formatDate(snowflakeDate(cursor))}`,
        );
      }
    }
    await this.store.completeBackfill(id);

    const durationMs = Date.now() - startedAt;
    this.track({
      name: 'backfill_conversation-finished',
      properties: { ...conversationProperties(conversation), rescan },
      extra: { messages, pages, durationMs },
    });
    return { messages, pages, durationMs };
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

function formatDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function formatDuration(ms: number): string {
  const seconds = Math.round(ms / 1000);
  return seconds < 60
    ? `${seconds}s`
    : `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, '0')}s`;
}
