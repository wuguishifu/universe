import { Injectable } from '@nestjs/common';
import { InteractionContextType, SlashCommandBuilder } from 'discord.js';
import { z } from 'zod';

import { CLIP_SECONDS } from '@projects/jankbot-contracts';

import { type InteractionReply } from '../discord/discord-rest.service';
import {
  type CommandHandler,
  type CommandInteraction,
  GUILD_ONLY_REPLY,
  parseOptions,
} from '../interactions/command-handler';
import { VoiceBotsService } from '../voice/voice-bots.service';
import { VoiceCommandClient } from '../voice/voice-command.client';

const clipOptions = z.object({
  seconds: z
    .number()
    .int()
    .min(CLIP_SECONDS.min)
    .max(CLIP_SECONDS.max)
    .default(CLIP_SECONDS.default),
});

/**
 * `/clip [seconds]`: posts the last few seconds of the caller's voice channel. The bot in it has the
 * audio; DeliverClipProcessor replies once the stitcher has made it into a file.
 */
@Injectable()
export class ClipCommand implements CommandHandler {
  readonly ephemeral = false;
  readonly definition = new SlashCommandBuilder()
    .setName('clip')
    .setDescription('Post what was just said in your voice channel')
    .setContexts(InteractionContextType.Guild)
    .addIntegerOption((option) =>
      option
        .setName('seconds')
        .setDescription(`How far back to go (default: ${CLIP_SECONDS.default})`)
        .setMinValue(CLIP_SECONDS.min)
        .setMaxValue(CLIP_SECONDS.max),
    )
    .toJSON();

  constructor(
    private readonly bots: VoiceBotsService,
    private readonly voiceCommands: VoiceCommandClient,
  ) {}

  async handle(
    interaction: CommandInteraction,
  ): Promise<InteractionReply | null> {
    const { guildId, voiceChannelId, receivedAt } = interaction;
    if (!guildId) return GUILD_ONLY_REPLY;
    const { seconds } = parseOptions(interaction, clipOptions);
    if (!voiceChannelId) {
      return { content: 'Join a voice channel first, then run `/clip`.' };
    }

    const bot = (await this.bots.statuses(guildId)).find(
      (status) =>
        status.state === 'in-channel' && status.channelId === voiceChannelId,
    );
    if (!bot) {
      return {
        content:
          'No bot is listening in your channel, so there is nothing to clip. Send one with `/join`.',
      };
    }

    const result = await this.voiceCommands.send(bot.name, {
      guildId,
      command: {
        action: 'clip',
        channelId: voiceChannelId,
        // From when it was run, not from when the gateway gets to it.
        startsAt: receivedAt - seconds * 1000,
        endsAt: receivedAt,
        reply: {
          interactionId: interaction.interactionId,
          applicationId: interaction.applicationId,
          token: interaction.token,
          receivedAt,
        },
      },
    });
    if (result === 'timeout') {
      return { content: `${bot.name} didn't respond in time. Try again?` };
    }
    switch (result.status) {
      case 'clip-queued':
        return null;
      case 'expired':
        return {
          content: `That took too long to reach ${bot.name}, so the audio is gone.`,
        };
      case 'nothing-heard':
        return {
          content: `${bot.name} didn't hear anything in the last ${seconds} seconds.`,
        };
      default:
        throw new Error(`${bot.name} answered /clip with ${result.status}`);
    }
  }
}
