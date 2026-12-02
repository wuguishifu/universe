import { type APIThreadChannel } from 'discord.js';

import { conversationKind } from './channels';
import { type DiscordApi } from './discord-api';
import {
  type Conversation,
  type ConversationInput,
  type InsightsStore,
} from './insights-store';
import { type ScraperLogger } from './tracking';

/** Finds the threads of indexed channels and forums, and stores them as conversations. */
export class ThreadDiscovery {
  constructor(
    private readonly api: DiscordApi,
    private readonly store: InsightsStore,
    private readonly logger: ScraperLogger,
  ) {}

  /**
   * Stores every active thread whose parent is one of `parents`. The server's active threads come
   * from one call, so this is cheap enough to run on every startup.
   */
  async storeActiveThreads(
    guildId: string,
    parents: readonly Conversation[],
  ): Promise<ConversationInput[]> {
    const parentIds = new Set(
      parents.map((parent) => parent.sourceConversationId),
    );
    const threads = (await this.api.getActiveThreads(guildId)).filter(
      (thread) => thread.parent_id && parentIds.has(thread.parent_id),
    );
    return this.storeThreads(guildId, threads);
  }

  /**
   * Stores a channel's or forum's archived threads: public ones always, private ones when the bot
   * has Manage Threads (otherwise they're skipped, with a warning).
   */
  async storeArchivedThreads(
    parent: Conversation,
  ): Promise<ConversationInput[]> {
    const id = parent.sourceConversationId;
    const [publicThreads, privateThreads] = await Promise.all([
      this.api.getArchivedThreads(id, 'public'),
      this.api.getArchivedThreads(id, 'private'),
    ]);
    if (privateThreads === null) {
      this.logger.warn(
        `[${parent.containerId}] #${parent.name}: skipping archived private threads (needs Manage Threads and Read Message History in the channel)`,
      );
    }
    return this.storeThreads(parent.containerId, [
      ...(publicThreads ?? []),
      ...(privateThreads ?? []),
    ]);
  }

  private async storeThreads(
    guildId: string,
    threads: APIThreadChannel[],
  ): Promise<ConversationInput[]> {
    const inputs: ConversationInput[] = [];
    for (const thread of threads) {
      if (conversationKind(thread.type) !== 'thread' || !thread.parent_id) {
        continue;
      }
      const input: ConversationInput = {
        id: thread.id,
        containerId: guildId,
        parentConversationId: thread.parent_id,
        kind: 'thread',
        name: thread.name,
      };
      await this.store.upsertConversation(input);
      inputs.push(input);
    }
    return inputs;
  }
}
