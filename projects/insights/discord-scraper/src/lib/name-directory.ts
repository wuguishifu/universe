import { type DiscordApi } from './discord-api';
import { type InsightsStore } from './insights-store';
import {
  displayName,
  knownAuthorName,
  mentionedNickname,
  type MentionSource,
} from './messages';
import { collectMentionIds, type MentionNames } from './normalize';

/** Roles and channel names change rarely; a few minutes' staleness only affects new messages. */
const GUILD_NAMES_TTL_MS = 10 * 60 * 1000;

type GuildNames = {
  roles: Map<string, string>;
  channels: Map<string, string>;
  fetchedAt: number;
};

/**
 * Looks up the names a batch of messages mentions: members from insights.authors (falling back to
 * the users Discord sends with each message), and roles and channels from Discord, cached per
 * server.
 */
export class NameDirectory {
  private readonly guilds = new Map<string, Promise<GuildNames>>();

  constructor(
    private readonly api: DiscordApi,
    private readonly store: InsightsStore,
  ) {}

  async namesFor(
    containerId: string,
    messages: MentionSource[],
  ): Promise<MentionNames> {
    const ids = collectMentionIds(messages.map((message) => message.content));
    const users = new Map<string, string>();

    // Discord sends the mentioned users (with their member, over the gateway) with each message.
    for (const message of messages) {
      for (const user of message.mentions ?? []) {
        users.set(user.id, displayName(user, mentionedNickname(user)));
      }
    }
    // insights.authors has nicknames, which REST's mentions don't.
    const known = await this.store.findAuthors(containerId, ids.users);
    for (const [userId, author] of known) {
      if (!users.has(userId) || author.nickname) {
        users.set(userId, knownAuthorName(author));
      }
    }

    if (ids.roles.size === 0 && ids.channels.size === 0) {
      return { users, roles: new Map(), channels: new Map() };
    }
    const guild = await this.guildNames(containerId);
    const channels = new Map(guild.channels);
    // Threads aren't in the server's channel list, but the ones we index are stored.
    for (const id of ids.channels) {
      if (channels.has(id)) continue;
      const conversation = await this.store.getConversation(id);
      if (conversation) channels.set(id, conversation.name);
    }
    return { users, roles: guild.roles, channels };
  }

  private async guildNames(guildId: string): Promise<GuildNames> {
    const cached = this.guilds.get(guildId);
    if (cached) {
      const names = await cached.catch(() => undefined);
      if (names && Date.now() - names.fetchedAt < GUILD_NAMES_TTL_MS) {
        return names;
      }
    }
    const fetching = (async (): Promise<GuildNames> => {
      const [roles, channels] = await Promise.all([
        this.api.getGuildRoles(guildId),
        this.api.getGuildChannels(guildId),
      ]);
      return {
        roles: new Map(roles.map((role) => [role.id, role.name])),
        channels: new Map(
          channels.map((channel) => [channel.id, channel.name ?? 'unknown']),
        ),
        fetchedAt: Date.now(),
      };
    })();
    this.guilds.set(guildId, fetching);
    fetching.catch(() => this.guilds.delete(guildId));
    return fetching;
  }
}
