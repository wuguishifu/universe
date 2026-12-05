import {
  Injectable,
  Logger,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';

import {
  type Conversation,
  conversationKind,
  type ConversationRef,
  type DiscordScraper,
  errorMessage,
  hasOwnMessages,
  toConversationRef,
} from '@projects/insights-discord-scraper';

import { InjectScraper } from '../scraper/scraper.module';

/** The channels script edits the whitelist in Postgres; changes apply within this long. */
const REFRESH_MS = 60_000;

/**
 * Which channels and threads are indexed, cached from insights.conversations. A thread the cache
 * doesn't know is looked up on Discord once, and stored if its parent is indexed.
 */
@Injectable()
export class WhitelistService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WhitelistService.name);

  private enabled = new Map<string, Conversation>();
  private threads = new Map<string, Conversation>();
  /** Channels found not to be indexed since the last refresh. */
  private ignored = new Set<string>();
  private loading?: Promise<void>;
  private timer?: NodeJS.Timeout;

  constructor(@InjectScraper() private readonly scraper: DiscordScraper) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      this.refresh().catch((error) =>
        this.logger.warn(
          `Couldn't refresh the whitelist: ${errorMessage(error)}`,
        ),
      );
    }, REFRESH_MS);
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async refresh(): Promise<void> {
    const enabled = await this.scraper.store.listEnabled();
    const threads = await this.scraper.store.listThreads(
      enabled.map((channel) => channel.sourceConversationId),
    );
    this.enabled = byId(enabled);
    this.threads = byId(threads);
    this.ignored.clear();
  }

  isEnabledChannel(channelId: string): boolean {
    return this.enabled.has(channelId);
  }

  /** Where a message in `channelId` is stored, or null if that channel isn't indexed. */
  async resolve(channelId: string): Promise<ConversationRef | null> {
    // Forgotten on failure, so a brief Postgres outage doesn't stop live indexing until a restart.
    this.loading ??= this.refresh().catch((error: unknown) => {
      this.loading = undefined;
      throw error;
    });
    await this.loading;

    const channel = this.enabled.get(channelId);
    if (channel) {
      return hasOwnMessages(channel.kind) ? toConversationRef(channel) : null;
    }
    const thread = this.threads.get(channelId);
    if (thread) return toConversationRef(thread);
    if (this.ignored.has(channelId)) return null;

    // Usually a thread created since the last refresh.
    const found = await this.scraper.api.getChannel(channelId);
    const parent =
      found && 'parent_id' in found && found.parent_id
        ? this.enabled.get(found.parent_id)
        : undefined;
    if (!found || !parent || conversationKind(found.type) !== 'thread') {
      this.ignored.add(channelId);
      return null;
    }
    await this.scraper.store.upsertConversation({
      id: found.id,
      containerId: parent.containerId,
      parentConversationId: parent.sourceConversationId,
      kind: 'thread',
      name: found.name ?? 'thread',
    });
    const stored = await this.scraper.store.getConversation(found.id);
    if (!stored) return null;
    this.threads.set(found.id, stored);
    return toConversationRef(stored);
  }
}

function byId(conversations: Conversation[]): Map<string, Conversation> {
  return new Map(
    conversations.map((conversation) => [
      conversation.sourceConversationId,
      conversation,
    ]),
  );
}
