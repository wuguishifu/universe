import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  type APIChannel,
  Client,
  GatewayDispatchEvents,
  type GatewayGuildMemberAddDispatchData,
  type GatewayGuildMemberRemoveDispatchData,
  type GatewayGuildMemberUpdateDispatchData,
  type GatewayMessageDeleteBulkDispatchData,
  type GatewayMessageDeleteDispatchData,
} from 'discord.js';

import { TrackingService } from '@platform/analytics-client-nest';
import {
  conversationKind,
  type DiscordMessage,
  type DiscordScraper,
  errorMessage,
  extractImages,
  isBotMessage,
  toAuthor,
} from '@projects/insights-discord-scraper';

import { EmbeddingQueueService } from '../embedding/embedding-queue.service';
import { InjectScraper } from '../scraper/scraper.module';

import { WhitelistService } from './whitelist.service';

type MessageEventKind = 'create' | 'edit';

/**
 * Indexes messages as they're sent, edited and deleted, and keeps member and thread names current.
 * It handles the gateway's raw events, whose messages are the same objects REST returns, so live
 * and backfilled rows (and their `raw`) look alike.
 */
@Injectable()
export class LiveIndexerService implements OnModuleInit {
  private readonly logger = new Logger(LiveIndexerService.name);

  constructor(
    private readonly client: Client,
    @InjectScraper() private readonly scraper: DiscordScraper,
    private readonly whitelist: WhitelistService,
    private readonly embeddingQueue: EmbeddingQueueService,
    private readonly trackingService: TrackingService,
  ) {}

  onModuleInit() {
    this.on(GatewayDispatchEvents.MessageCreate, (message: DiscordMessage) =>
      this.onMessage(message, 'create'),
    );
    this.on(GatewayDispatchEvents.MessageUpdate, (message: DiscordMessage) =>
      this.onUpdate(message),
    );
    this.on(
      GatewayDispatchEvents.MessageDelete,
      ({ id, guild_id }: GatewayMessageDeleteDispatchData) =>
        this.onDeleted(guild_id, [id]),
    );
    this.on(
      GatewayDispatchEvents.MessageDeleteBulk,
      ({ ids, guild_id }: GatewayMessageDeleteBulkDispatchData) =>
        this.onDeleted(guild_id, ids),
    );
    this.on(
      GatewayDispatchEvents.GuildMemberAdd,
      (member: GatewayGuildMemberAddDispatchData) => this.onMember(member),
    );
    this.on(
      GatewayDispatchEvents.GuildMemberUpdate,
      (member: GatewayGuildMemberUpdateDispatchData) => this.onMember(member),
    );
    this.on(
      GatewayDispatchEvents.GuildMemberRemove,
      ({ guild_id, user }: GatewayGuildMemberRemoveDispatchData) =>
        this.scraper.store.markAuthorLeft(guild_id, user.id),
    );
    this.on(GatewayDispatchEvents.ThreadCreate, (thread: APIChannel) =>
      this.onThread(thread),
    );
    this.on(GatewayDispatchEvents.ThreadUpdate, (thread: APIChannel) =>
      this.onThread(thread),
    );
    this.on(GatewayDispatchEvents.ChannelUpdate, (channel: APIChannel) =>
      this.scraper.store.renameConversation(channel.id, channel.name ?? ''),
    );
  }

  /**
   * Handles a raw gateway event, logging failures (an event isn't retried). The handler gets a
   * copy: right after emitting, discord.js builds its own objects from the same payload and
   * mutates it (`member.user = mention` on every mentioned member, a circular reference), which
   * would otherwise break storing `raw` once the handler's first `await` returns.
   */
  private on<T>(
    event: GatewayDispatchEvents,
    handler: (data: T) => Promise<unknown>,
  ) {
    this.client.ws.on(event, (data: T) => {
      handler(structuredClone(data)).catch((error: unknown) =>
        this.logger.error(`${event} failed: ${errorMessage(error)}`),
      );
    });
  }

  /**
   * Discord may send an update with only some of the message's fields (an embed unfurling, say);
   * one without them is fetched whole rather than stored as is.
   */
  private async onUpdate(update: DiscordMessage): Promise<void> {
    // The gateway's typing claims a full message; a partial one breaks that, hence the `?.`.
    if (update.author?.id !== undefined && update.type !== undefined) {
      return this.onMessage(update, 'edit');
    }
    if (!update.guild_id) return;
    if (!(await this.whitelist.resolve(update.channel_id))) return;
    const message = await this.scraper.api.getMessage(
      update.channel_id,
      update.id,
    );
    if (!message) return;
    await this.onMessage({ ...message, guild_id: update.guild_id }, 'edit');
  }

  private async onMessage(
    message: DiscordMessage,
    kind: MessageEventKind,
  ): Promise<void> {
    if (!message.guild_id) return;
    const conversation = await this.whitelist.resolve(message.channel_id);
    if (!conversation) return;

    const stored = await this.scraper.ingestor.ingest([message], conversation);
    const [row] = stored;
    if (!row) return;
    const at =
      kind === 'edit' && message.edited_timestamp
        ? message.edited_timestamp
        : message.timestamp;
    this.trackingService.trackEvent({
      name: 'discord_message-ingested',
      properties: {
        kind,
        guildId: message.guild_id,
        conversationId: message.channel_id,
        messageId: message.id,
        embeddable: row.embedText !== null,
        // Bots' images aren't searched (see MessageIngestor).
        imageCount: isBotMessage(message) ? 0 : extractImages(message).length,
      },
      extra: { ingestLagMs: Date.now() - new Date(at).getTime() },
    });
    await this.embeddingQueue.enqueueIfStale(stored, 'live');
  }

  private async onDeleted(
    guildId: string | undefined,
    ids: string[],
  ): Promise<void> {
    const deleted = await this.scraper.store.deleteMessages(ids);
    if (deleted.length === 0) return;
    this.trackingService.trackEvent({
      name: 'discord_message-deleted',
      properties: {
        guildId: guildId ?? null,
        conversationId: deleted[0]?.conversationId ?? null,
        count: deleted.length,
        imageCount: deleted.reduce((sum, m) => sum + m.imageCount, 0),
      },
      // The one event that keeps what was said: it's gone from the index and from Discord.
      extra: {
        messages: deleted.map((message) => ({
          messageId: message.sourceMessageId,
          authorId: message.authorId,
          createdAt: message.createdAt.toISOString(),
          content: message.content,
        })),
      },
    });
  }

  private async onMember(
    member:
      GatewayGuildMemberAddDispatchData | GatewayGuildMemberUpdateDispatchData,
  ): Promise<void> {
    await this.scraper.store.upsertAuthors([
      toAuthor(member.guild_id, { ...member, avatar: member.avatar ?? null }),
    ]);
  }

  private async onThread(thread: APIChannel): Promise<void> {
    if (conversationKind(thread.type) !== 'thread') return;
    if (!('parent_id' in thread) || !thread.parent_id || !thread.guild_id) {
      return;
    }
    if (!this.whitelist.isEnabledChannel(thread.parent_id)) return;
    await this.scraper.store.upsertConversation({
      id: thread.id,
      containerId: thread.guild_id,
      parentConversationId: thread.parent_id,
      kind: 'thread',
      name: thread.name ?? 'thread',
    });
  }
}
