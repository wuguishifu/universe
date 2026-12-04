import {
  type APIChannel,
  type APIGuildMember,
  type APIRole,
  type APIThreadChannel,
  DiscordAPIError,
  type REST,
  RESTJSONErrorCodes,
  Routes,
} from 'discord.js';
import { z } from 'zod';

import { type DiscordMessage } from './messages';
import { MESSAGES_PAGE_SIZE } from './snowflakes';

/** The most members Discord returns per page. */
export const MEMBERS_PAGE_SIZE = 1000;

/** The most attachment URLs Discord refreshes per request. */
export const REFRESH_URLS_LIMIT = 50;

const refreshedUrlsSchema = z.object({
  refreshed_urls: z.array(
    z.object({ original: z.string(), refreshed: z.string() }),
  ),
});

type ArchivedThreads = {
  threads: APIThreadChannel[];
  has_more: boolean;
};

/**
 * The parts of Discord's HTTP API the indexer reads. `@discordjs/rest` queues requests per rate
 * limit bucket and waits out 429s, so callers can just await; limits aren't shared between
 * processes, so keep concurrency modest when the bot and a script run at once.
 */
export class DiscordApi {
  constructor(readonly rest: REST) {}

  /**
   * Discord's response, typed by discord-api-types. It isn't validated: those types are Discord's
   * own schema, messages are stored whole in `raw`, and validating every field here would only
   * duplicate them.
   */
  private async get<T>(
    route: `/${string}`,
    query?: URLSearchParams,
  ): Promise<T> {
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    return (await this.rest.get(route, query ? { query } : {})) as T;
  }

  /**
   * Fresh, signed copies of attachment URLs, by the URL given. Discord's attachment URLs expire
   * about a day after they're fetched; any bot can refresh any of them, so this works for old
   * messages too. At most REFRESH_URLS_LIMIT per call.
   */
  async refreshAttachmentUrls(urls: string[]): Promise<Map<string, string>> {
    if (urls.length === 0) return new Map();
    const response = await this.rest.post('/attachments/refresh-urls', {
      body: { attachment_urls: urls },
    });
    const { refreshed_urls } = refreshedUrlsSchema.parse(response);
    return new Map(refreshed_urls.map((url) => [url.original, url.refreshed]));
  }

  /** Up to MESSAGES_PAGE_SIZE messages before or after `cursor` (or the newest), newest first. */
  getMessages(
    channelId: string,
    cursor?: { before: string } | { after: string },
  ): Promise<DiscordMessage[]> {
    const query = new URLSearchParams({ limit: String(MESSAGES_PAGE_SIZE) });
    if (cursor && 'before' in cursor) query.set('before', cursor.before);
    if (cursor && 'after' in cursor) query.set('after', cursor.after);
    return this.get<DiscordMessage[]>(Routes.channelMessages(channelId), query);
  }

  async getMessage(
    channelId: string,
    messageId: string,
  ): Promise<DiscordMessage | null> {
    try {
      return await this.get<DiscordMessage>(
        Routes.channelMessage(channelId, messageId),
      );
    } catch (error) {
      if (isDiscordError(error, RESTJSONErrorCodes.UnknownMessage)) return null;
      throw error;
    }
  }

  /**
   * Whether the bot can read a channel's history. Without Read Message History Discord answers a
   * message listing with an empty page rather than an error, so an empty channel and an unreadable
   * one look alike; this tells them apart by reading the channel's last message.
   */
  async checkHistoryAccess(
    channelId: string,
  ): Promise<'readable' | 'denied' | 'empty'> {
    const channel = await this.getChannel(channelId);
    if (!channel) return 'denied';
    const lastMessageId =
      'last_message_id' in channel ? channel.last_message_id : null;
    if (!lastMessageId) return 'empty';
    try {
      // null when that message was deleted, which only an empty channel would leave behind.
      return (await this.getMessage(channelId, lastMessageId))
        ? 'readable'
        : 'empty';
    } catch (error) {
      if (
        isDiscordError(error, RESTJSONErrorCodes.MissingAccess) ||
        isDiscordError(error, RESTJSONErrorCodes.MissingPermissions)
      ) {
        return 'denied';
      }
      throw error;
    }
  }

  /** null when the channel is gone or the bot can't see it. */
  async getChannel(channelId: string): Promise<APIChannel | null> {
    try {
      return await this.get<APIChannel>(Routes.channel(channelId));
    } catch (error) {
      if (
        isDiscordError(error, RESTJSONErrorCodes.UnknownChannel) ||
        isDiscordError(error, RESTJSONErrorCodes.MissingAccess)
      ) {
        return null;
      }
      throw error;
    }
  }

  getGuildChannels(guildId: string): Promise<APIChannel[]> {
    return this.get<APIChannel[]>(Routes.guildChannels(guildId));
  }

  getGuildRoles(guildId: string): Promise<APIRole[]> {
    return this.get<APIRole[]>(Routes.guildRoles(guildId));
  }

  /** Every active thread in the server the bot can see. */
  async getActiveThreads(guildId: string): Promise<APIThreadChannel[]> {
    const { threads } = await this.get<{ threads: APIThreadChannel[] }>(
      Routes.guildActiveThreads(guildId),
    );
    return threads;
  }

  /**
   * Every archived thread of a channel or forum, newest archived first. Private ones need the bot
   * to have Manage Threads; without it this returns null for them.
   */
  async getArchivedThreads(
    channelId: string,
    visibility: 'public' | 'private',
  ): Promise<APIThreadChannel[] | null> {
    const threads: APIThreadChannel[] = [];
    let before: string | undefined;
    for (;;) {
      const query = new URLSearchParams({ limit: '100' });
      if (before) query.set('before', before);
      let page: ArchivedThreads;
      try {
        page = await this.get<ArchivedThreads>(
          Routes.channelThreads(channelId, visibility),
          query,
        );
      } catch (error) {
        if (
          isDiscordError(error, RESTJSONErrorCodes.MissingPermissions) ||
          isDiscordError(error, RESTJSONErrorCodes.MissingAccess)
        ) {
          return visibility === 'private' ? null : threads;
        }
        throw error;
      }
      threads.push(...page.threads);
      const last = page.threads.at(-1);
      if (!page.has_more || !last?.thread_metadata) return threads;
      // Discord pages archived threads by when they were archived.
      before = last.thread_metadata.archive_timestamp;
    }
  }

  /** Up to MEMBERS_PAGE_SIZE members after `after`, by user ID. Needs the Server Members intent. */
  getMembers(guildId: string, after?: string): Promise<APIGuildMember[]> {
    const query = new URLSearchParams({ limit: String(MEMBERS_PAGE_SIZE) });
    if (after) query.set('after', after);
    return this.get<APIGuildMember[]>(Routes.guildMembers(guildId), query);
  }
}

export function isDiscordError(
  error: unknown,
  code: RESTJSONErrorCodes,
): boolean {
  return error instanceof DiscordAPIError && error.code === code;
}
