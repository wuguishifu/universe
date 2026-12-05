import { type APIGuildMember } from 'discord.js';

import { type DiscordApi } from './discord-api';
import { type AuthorInput, type InsightsStore } from './insights-store';
import { type ScraperLogger, type TrackEvent } from './tracking';

/**
 * Copies a server's member list into insights.authors, so names (and nicknames, which REST
 * messages lack) resolve without asking Discord per message. Needs the Server Members intent.
 */
export class AuthorsRefresher {
  constructor(
    private readonly api: DiscordApi,
    private readonly store: InsightsStore,
    private readonly track: TrackEvent,
    private readonly logger: ScraperLogger,
  ) {}

  async refresh(guildId: string): Promise<void> {
    const startedAt = new Date();
    let members = 0;
    let after: string | undefined;
    for (;;) {
      const page = await this.api.getMembers(guildId, after);
      await this.store.upsertAuthors(
        page.map((member) => toAuthor(guildId, member)),
      );
      members += page.length;
      const last = page.at(-1);
      // Members come in user ID order, so the last one is where the next page starts.
      if (!last?.user || page.length === 0) break;
      after = last.user.id;
    }
    const left = await this.store.markAuthorsLeftUnlessSeenSince(
      guildId,
      startedAt,
    );

    const durationMs = Date.now() - startedAt.getTime();
    this.logger.log(
      `[${guildId}] Refreshed ${members} members (${left} left) in ${durationMs}ms`,
    );
    this.track({
      name: 'authors_refresh-finished',
      properties: { guildId },
      extra: { members, left, durationMs },
    });
  }
}

/** A member as stored; also used for the gateway's member events, which have the same shape. */
export function toAuthor(
  guildId: string,
  member: Pick<APIGuildMember, 'user' | 'nick' | 'avatar'>,
): AuthorInput {
  return {
    containerId: guildId,
    userId: member.user.id,
    username: member.user.username,
    globalName: member.user.global_name ?? null,
    nickname: member.nick ?? null,
    avatar: member.avatar ?? member.user.avatar ?? null,
    isBot: member.user.bot === true,
  };
}
