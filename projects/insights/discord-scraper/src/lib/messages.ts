// Pure, with only type imports, so `node --test` can load it on Node's type stripping.
import type {
  APIAttachment,
  APIGuildMember,
  APIMessage,
  APIUser,
} from 'discord.js';

import type { InsightsAttachment } from '@projects/insights-db-schema';

/** Discord's message types worth keeping; joins, pins, boosts and the like aren't. */
export const STORED_MESSAGE_TYPES: ReadonlySet<number> = new Set([
  0, // DEFAULT
  19, // REPLY
  20, // CHAT_INPUT_COMMAND (a bot's reply to a slash command; stored, never embedded)
  21, // THREAD_STARTER_MESSAGE
]);

const REPLY = 19;

/**
 * A message as Discord sends it, over REST or the gateway. The gateway's also has the author's
 * `member` (with their nickname) and `guild_id`; REST's has neither.
 */
export type DiscordMessage = APIMessage & {
  guild_id?: string;
  member?: Partial<Pick<APIGuildMember, 'nick'>>;
};

/** What names a message mentions: its text, and the users Discord sent along with it. */
export type MentionSource = {
  content: string;
  mentions?: APIUser[];
};

/** Where a message was sent, as stored with it. */
export type ConversationRef = {
  containerId: string;
  conversationId: string;
  parentConversationId: string | null;
};

/** A member's names as stored in insights.authors. */
export type KnownAuthor = {
  username: string;
  globalName: string | null;
  nickname: string | null;
};

/** The columns of an insights.messages row that come straight from the message. */
export type MappedMessage = {
  source: 'discord';
  sourceMessageId: string;
  containerId: string;
  conversationId: string;
  parentConversationId: string | null;
  authorId: string;
  authorName: string;
  authorIsBot: boolean;
  type: number;
  content: string;
  replyToSourceMessageId: string | null;
  attachments: InsightsAttachment[];
  createdAt: Date;
  editedAt: Date | null;
  raw: DiscordMessage;
};

export function isStoredMessage(message: Pick<APIMessage, 'type'>): boolean {
  return STORED_MESSAGE_TYPES.has(message.type);
}

/** A mentioned user's nickname, when the gateway sent their member along (REST doesn't). */
export function mentionedNickname(user: APIUser): string | undefined {
  if (!('member' in user)) return undefined;
  const { member } = user;
  if (typeof member !== 'object' || member === null || !('nick' in member)) {
    return undefined;
  }
  return typeof member.nick === 'string' ? member.nick : undefined;
}

/** How people see someone in a server: nickname, then display name, then username. */
export function displayName(
  user: Pick<APIUser, 'username' | 'global_name'>,
  nickname?: string | null,
): string {
  return nickname || user.global_name || user.username;
}

export function knownAuthorName(author: KnownAuthor): string {
  return author.nickname || author.globalName || author.username;
}

/** Bots, and webhooks (which post as a user that isn't flagged as a bot). */
export function isBotMessage(message: DiscordMessage): boolean {
  return message.author.bot === true || message.webhook_id !== undefined;
}

export function mapDiscordMessage(
  message: DiscordMessage,
  conversation: ConversationRef,
  knownAuthor?: KnownAuthor,
): MappedMessage {
  const authorName = message.member?.nick
    ? message.member.nick
    : knownAuthor && !message.webhook_id
      ? knownAuthorName(knownAuthor)
      : displayName(message.author);

  return {
    source: 'discord',
    sourceMessageId: message.id,
    containerId: conversation.containerId,
    conversationId: conversation.conversationId,
    parentConversationId: conversation.parentConversationId,
    authorId: message.author.id,
    authorName,
    authorIsBot: isBotMessage(message),
    type: message.type,
    content: message.content ?? '',
    // Thread starters and forwards reference a message too, but aren't replies to it.
    replyToSourceMessageId:
      message.type === REPLY
        ? (message.message_reference?.message_id ?? null)
        : null,
    attachments: (message.attachments ?? []).map(toAttachment),
    createdAt: new Date(message.timestamp),
    editedAt: message.edited_timestamp
      ? new Date(message.edited_timestamp)
      : null,
    raw: message,
  };
}

function toAttachment(attachment: APIAttachment): InsightsAttachment {
  return {
    id: attachment.id,
    filename: attachment.filename,
    contentType: attachment.content_type ?? null,
    size: attachment.size,
    url: attachment.url,
  };
}
