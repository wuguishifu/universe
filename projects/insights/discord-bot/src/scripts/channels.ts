import { Inject, Injectable, Logger, Module } from '@nestjs/common';

import {
  conversationKind,
  type DiscordScraper,
  hasOwnMessages,
} from '@projects/insights-discord-scraper';

import { EnvironmentService } from '../config/environment';
import { DISCORD_SCRAPER } from '../modules/scraper/scraper.module';

import { runScript, type ScriptArgs, UsageError } from './run-script';
import { ScriptsModule } from './scripts.module';

const USAGE = `nx channels insights-discord-bot <command>

  list                    indexed channels, with their backfill progress and message counts
  add <channel id>        index a channel or forum (then run the backfill)
  remove <channel id>     stop indexing it; what's stored stays searchable
  purge <channel id> --yes
                          delete everything stored from a removed channel`;

@Injectable()
class ChannelsCommand {
  private readonly logger = new Logger('Channels');

  constructor(
    @Inject(DISCORD_SCRAPER) private readonly scraper: DiscordScraper,
    private readonly environmentService: EnvironmentService,
  ) {}

  run({ positionals, values }: ScriptArgs): Promise<void> {
    const [command, channelId] = positionals;
    switch (command) {
      case 'list':
        return this.list();
      case 'add':
        return this.add(required(channelId));
      case 'remove':
        return this.remove(required(channelId));
      case 'purge':
        return this.purge(required(channelId), values.yes === true);
      default:
        return Promise.reject(
          new UsageError(
            command ? `Unknown command: ${command}` : 'Missing a command',
          ),
        );
    }
  }

  private async list(): Promise<void> {
    const { store } = this.scraper;
    const [conversations, counts] = await Promise.all([
      store.listConversations(),
      store.countsByChannel(this.environmentService.environment.embeddingModel),
    ]);
    const channels = conversations.filter((c) => c.kind !== 'thread');
    if (channels.length === 0) {
      this.logger.log('No channels yet; add one with `add <channel id>`');
      return;
    }
    console.table(
      channels.map((channel) => {
        const count = counts.get(channel.sourceConversationId);
        return {
          id: channel.sourceConversationId,
          server: channel.containerId,
          name: channel.name,
          kind: channel.kind,
          enabled: channel.enabled,
          threads: conversations.filter(
            (c) => c.parentConversationId === channel.sourceConversationId,
          ).length,
          backfill: channel.backfillCompletedAt
            ? `done ${channel.backfillCompletedAt.toISOString().slice(0, 10)}`
            : channel.backfillBeforeId
              ? 'partial'
              : 'not started',
          messages: count?.messages ?? 0,
          embedded: count?.embedded ?? 0,
        };
      }),
    );
  }

  private async add(channelId: string): Promise<void> {
    const channel = await this.scraper.api.getChannel(channelId);
    if (!channel) {
      throw new Error(
        `Channel ${channelId} doesn't exist or the bot can't see it`,
      );
    }
    const kind = conversationKind(channel.type);
    if (kind === 'thread') {
      throw new Error(
        'Threads are indexed with their channel; add the channel instead',
      );
    }
    const guildId = 'guild_id' in channel ? channel.guild_id : undefined;
    if (!kind || !guildId) {
      throw new Error(
        `Channel ${channelId} isn't a server text channel or forum`,
      );
    }
    await this.scraper.store.upsertConversation({
      id: channel.id,
      containerId: guildId,
      parentConversationId: null,
      kind,
      name: channel.name ?? channel.id,
    });
    await this.scraper.store.setEnabled(channel.id, true);
    if (
      hasOwnMessages(kind) &&
      (await this.scraper.api.checkHistoryAccess(channel.id)) === 'denied'
    ) {
      this.logger.warn(
        `The bot can see #${channel.name} but not read its history, so the backfill would find nothing: allow Read Message History for it in the channel's permissions`,
      );
    }
    this.logger.log(
      `Indexing #${channel.name} (${kind}). The bot picks it up within a minute; backfill its history with \`nx backfill insights-discord-bot --channel=${channel.id}\``,
    );
  }

  private async remove(channelId: string): Promise<void> {
    if (!(await this.scraper.store.setEnabled(channelId, false))) {
      throw new Error(`Channel ${channelId} isn't in the list`);
    }
    this.logger.log(
      `Stopped indexing ${channelId}. Its messages stay searchable until you purge it.`,
    );
  }

  private async purge(channelId: string, confirmed: boolean): Promise<void> {
    const channel = await this.scraper.store.getConversation(channelId);
    if (!channel || channel.kind === 'thread') {
      throw new Error(`Channel ${channelId} isn't in the list`);
    }
    if (channel.enabled) {
      throw new Error(
        `#${channel.name} is still indexed; remove it first, or the bot keeps adding to it`,
      );
    }
    if (!confirmed) {
      throw new UsageError(
        `This deletes every stored message from #${channel.name}; pass --yes to go ahead`,
      );
    }
    const { messages } = await this.scraper.store.purgeChannel(channelId);
    this.logger.log(`Deleted ${messages} messages from #${channel.name}`);
  }
}

function required(channelId: string | undefined): string {
  if (!channelId || !/^\d+$/.test(channelId)) {
    throw new UsageError('Give a channel ID');
  }
  return channelId;
}

@Module({ imports: [ScriptsModule], providers: [ChannelsCommand] })
class ChannelsModule {}

void runScript(
  ChannelsModule,
  { usage: USAGE, options: { yes: { type: 'boolean', default: false } } },
  (app, args) => app.get(ChannelsCommand).run(args),
);
