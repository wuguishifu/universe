// Pure, with no workspace imports, so `node --test` can load it on Node's type stripping.
import { createHash } from 'node:crypto';

/**
 * Bump whenever `normalizeContent` or `isWorthEmbedding` changes what they return: the bot then
 * redoes every stored message's embed_text on startup, and the sweep re-embeds what changed.
 */
export const NORMALIZER_VERSION = 1;

/** Fewest characters a message needs, once mentions, emoji and whitespace are left out. */
export const MIN_MEANINGFUL_CHARACTERS = 3;

/** Names for the IDs mentioned in a message. Anything missing reads as unknown. */
export type MentionNames = {
  users: ReadonlyMap<string, string>;
  roles: ReadonlyMap<string, string>;
  channels: ReadonlyMap<string, string>;
};

export type MentionIds = {
  users: Set<string>;
  roles: Set<string>;
  channels: Set<string>;
};

// Discord's message formatting: https://discord.com/developers/docs/reference#message-formatting
const USER_MENTION = /<@!?(\d+)>/g;
const ROLE_MENTION = /<@&(\d+)>/g;
const CHANNEL_MENTION = /<#(\d+)>/g;
const CUSTOM_EMOJI = /<a?:(\w+):\d+>/g;
const SLASH_COMMAND_MENTION = /<\/([^:>]+):\d+>/g;
const TIMESTAMP = /<t:(-?\d+)(?::[tTdDfFsSR])?>/g;
const ANY_MARKUP =
  /<(?:@[!&]?\d+|#\d+|a?:\w+:\d+|\/[^:>]+:\d+|t:-?\d+(?::\w)?)>/g;
// Pictographs, plus the joiners and modifiers that build emoji sequences out of them.
const UNICODE_EMOJI =
  /\p{Extended_Pictographic}|\p{Emoji_Modifier}|\p{Regional_Indicator}|\u200d|\ufe0f|\u20e3/gu;

/** The user, role and channel IDs `content` mentions, to look their names up. */
export function collectMentionIds(
  contents: Iterable<string>,
  into: MentionIds = {
    users: new Set(),
    roles: new Set(),
    channels: new Set(),
  },
): MentionIds {
  for (const content of contents) {
    addMatches(into.users, content, USER_MENTION);
    addMatches(into.roles, content, ROLE_MENTION);
    addMatches(into.channels, content, CHANNEL_MENTION);
  }
  return into;
}

/**
 * The text to embed for a message's content: mentions become names (`@alice`, `#general`,
 * `@mods`), custom emoji their `:name:`, slash commands `/name`, timestamps a UTC date and time,
 * and runs of whitespace collapse. The model knows none of the IDs, but it does know names.
 */
export function normalizeContent(content: string, names: MentionNames): string {
  return content
    .replace(
      USER_MENTION,
      (_, id: string) => `@${names.users.get(id) ?? 'unknown'}`,
    )
    .replace(
      ROLE_MENTION,
      (_, id: string) => `@${names.roles.get(id) ?? 'role'}`,
    )
    .replace(
      CHANNEL_MENTION,
      (_, id: string) => `#${names.channels.get(id) ?? 'unknown'}`,
    )
    .replace(CUSTOM_EMOJI, (_, name: string) => `:${name}:`)
    .replace(SLASH_COMMAND_MENTION, (_, name: string) => `/${name}`)
    .replace(TIMESTAMP, (_, seconds: string) =>
      formatTimestamp(Number(seconds)),
    )
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ ?\n[\s]*/g, '\n')
    .trim();
}

/**
 * Whether a message says enough to be worth a vector. Bots' and webhooks' messages are left out,
 * and so are messages with fewer than MIN_MEANINGFUL_CHARACTERS once mentions, emoji and
 * whitespace are removed (reactions like "lol" pass, "👍" or "@alice" don't).
 */
export function isWorthEmbedding(
  content: string,
  { authorIsBot }: { authorIsBot: boolean },
): boolean {
  if (authorIsBot) return false;
  const meaningful = content
    .replace(ANY_MARKUP, '')
    .replace(UNICODE_EMOJI, '')
    .replace(/\s+/g, '');
  return [...meaningful].length >= MIN_MEANINGFUL_CHARACTERS;
}

/** Identifies an embed_text; an embedding made from a different hash is stale. */
export function hashEmbedText(text: string): string {
  return createHash('sha256').update(text).digest('hex').slice(0, 32);
}

/** The embed_text for a message's content, or null when it isn't worth embedding. */
export function toEmbedText(
  content: string,
  names: MentionNames,
  { authorIsBot }: { authorIsBot: boolean },
): { embedText: string; embedTextHash: string } | null {
  if (!isWorthEmbedding(content, { authorIsBot })) return null;
  const embedText = normalizeContent(content, names);
  return { embedText, embedTextHash: hashEmbedText(embedText) };
}

function addMatches(into: Set<string>, content: string, pattern: RegExp) {
  for (const [, id] of content.matchAll(pattern)) {
    if (id) into.add(id);
  }
}

function formatTimestamp(seconds: number): string {
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return '';
  return `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
}
