// Pure, with only type imports, so `node --test` can load it on Node's type stripping.
import type { InsightsConversationKind } from '@projects/insights-db-schema';

// Discord's channel types: https://discord.com/developers/docs/resources/channel#channel-object-channel-types
const CHANNEL_KINDS: ReadonlyMap<number, InsightsConversationKind> = new Map([
  [0, 'channel'], // GUILD_TEXT
  [2, 'channel'], // GUILD_VOICE (its text chat)
  [5, 'channel'], // GUILD_ANNOUNCEMENT
  [13, 'channel'], // GUILD_STAGE_VOICE (its text chat)
  [15, 'forum'], // GUILD_FORUM
  [16, 'forum'], // GUILD_MEDIA
  [10, 'thread'], // ANNOUNCEMENT_THREAD
  [11, 'thread'], // PUBLIC_THREAD
  [12, 'thread'], // PRIVATE_THREAD
]);

/** What kind of conversation a Discord channel type is, or null for ones without messages. */
export function conversationKind(
  channelType: number,
): InsightsConversationKind | null {
  return CHANNEL_KINDS.get(channelType) ?? null;
}

/** Whether a channel has messages of its own, rather than only threads. */
export function hasOwnMessages(kind: InsightsConversationKind): boolean {
  return kind !== 'forum';
}
