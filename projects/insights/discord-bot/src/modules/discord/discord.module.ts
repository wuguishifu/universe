import { Global, Module } from '@nestjs/common';
import { Client, IntentsBitField } from 'discord.js';
import { NecordModule } from 'necord';

import { EnvironmentService } from '../../config/environment';
import { DISCORD_REST } from '../scraper/scraper.module';

import { DiscordLifecycle } from './discord.lifecycle';

@Global()
@Module({
  imports: [
    NecordModule.forRootAsync({
      inject: [EnvironmentService],
      useFactory: (environmentService: EnvironmentService) => ({
        token: environmentService.environment.discordToken,
        intents: [
          IntentsBitField.Flags.Guilds,
          IntentsBitField.Flags.GuildMessages,
          // Privileged: both have to be switched on for the application in Discord's developer
          // portal, or the bot can't log in.
          IntentsBitField.Flags.MessageContent,
          IntentsBitField.Flags.GuildMembers,
        ],
        // The bot has no commands.
        skipRegistration: true,
      }),
    }),
  ],
  providers: [
    DiscordLifecycle,
    {
      provide: DISCORD_REST,
      inject: [Client, EnvironmentService],
      // Discord.js sets the token on login; set it now so nothing can call REST without one.
      useFactory: (client: Client, environmentService: EnvironmentService) =>
        client.rest.setToken(environmentService.environment.discordToken),
    },
  ],
  exports: [DISCORD_REST],
})
export class DiscordModule {}
