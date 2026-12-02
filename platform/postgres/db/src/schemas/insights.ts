import { sql } from 'drizzle-orm';
import {
  bigint,
  bigserial,
  boolean,
  halfvec,
  index,
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

/**
 * Chat messages indexed for semantic search, from any source (Discord so far). Written by
 * insights-discord-bot and its scripts; searched through `@projects/insights-search`. The columns
 * are source-neutral so one search covers every source; each row also keeps the source's own
 * payload in `raw`, so features that need more of it don't need a rescrape.
 */
export const insightsPgSchema = pgSchema('insights');

export const INSIGHTS_SOURCES = ['discord'] as const;
export type InsightsSource = (typeof INSIGHTS_SOURCES)[number];

/**
 * - `channel`: holds messages directly (and may have threads).
 * - `forum`: holds only threads (Discord forum and media channels).
 * - `thread`: a thread under a channel or forum.
 */
export const INSIGHTS_CONVERSATION_KINDS = [
  'channel',
  'forum',
  'thread',
] as const;
export type InsightsConversationKind =
  (typeof INSIGHTS_CONVERSATION_KINDS)[number];

/**
 * Every message_embeddings vector has this many dimensions. A model with a different size needs a
 * migration (and a new HNSW index).
 */
export const INSIGHTS_EMBEDDING_DIMENSIONS = 1024;

/** Metadata of a message's attachments. The files themselves aren't kept. */
export type InsightsAttachment = {
  id: string;
  filename: string;
  contentType: string | null;
  size: number;
  url: string;
};

/**
 * Channels and threads: which are indexed, and how far their backfill has got. Threads are added
 * as they're found and are indexed whenever their parent is (`enabled` only matters on channels
 * and forums).
 */
export const insightsConversations = insightsPgSchema.table(
  'conversations',
  {
    source: text('source', { enum: INSIGHTS_SOURCES }).notNull(),
    sourceConversationId: text('source_conversation_id').notNull(),
    /** The Discord server. */
    containerId: text('container_id').notNull(),
    /** A thread's channel or forum. */
    parentConversationId: text('parent_conversation_id'),
    kind: text('kind', { enum: INSIGHTS_CONVERSATION_KINDS }).notNull(),
    name: text('name').notNull(),
    enabled: boolean('enabled').notNull().default(false),
    /**
     * The backfill pages backwards from the newest message; this is the oldest message it has
     * stored so far, so an interrupted backfill picks up where it stopped.
     */
    backfillBeforeId: text('backfill_before_id'),
    /** Set once the backfill reaches the first message. Cleared by a purge. */
    backfillCompletedAt: timestamp('backfill_completed_at', {
      withTimezone: true,
    }),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    primaryKey({ columns: [table.source, table.sourceConversationId] }),
    index('conversations_parent_idx').on(
      table.source,
      table.parentConversationId,
    ),
  ],
);

/**
 * Members of each server, so names resolve without asking the source each time. Members who
 * leave keep their last known names.
 */
export const insightsAuthors = insightsPgSchema.table(
  'authors',
  {
    source: text('source', { enum: INSIGHTS_SOURCES }).notNull(),
    containerId: text('container_id').notNull(),
    sourceUserId: text('source_user_id').notNull(),
    username: text('username').notNull(),
    globalName: text('global_name'),
    /** The member's name in this server, if they set one. */
    nickname: text('nickname'),
    /** Discord's avatar hash (the server avatar if they set one). */
    avatar: text('avatar'),
    isBot: boolean('is_bot').notNull().default(false),
    leftAt: timestamp('left_at', { withTimezone: true }),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    primaryKey({
      columns: [table.source, table.containerId, table.sourceUserId],
    }),
  ],
);

export const insightsMessages = insightsPgSchema.table(
  'messages',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    source: text('source', { enum: INSIGHTS_SOURCES }).notNull(),
    sourceMessageId: text('source_message_id').notNull(),
    containerId: text('container_id').notNull(),
    /** The channel or thread it was sent in. */
    conversationId: text('conversation_id').notNull(),
    /** For a message in a thread, the thread's channel or forum. */
    parentConversationId: text('parent_conversation_id'),
    authorId: text('author_id').notNull(),
    /** The author's name when the message was first stored; later renames don't change it. */
    authorName: text('author_name').notNull(),
    /** Bots and webhooks. Their messages are stored but not embedded. */
    authorIsBot: boolean('author_is_bot').notNull(),
    /** The source's message type (Discord's `type`). */
    type: integer('type').notNull(),
    content: text('content').notNull(),
    replyToSourceMessageId: text('reply_to_source_message_id'),
    attachments: jsonb('attachments')
      .$type<InsightsAttachment[]>()
      .notNull()
      .default(sql`'[]'::jsonb`),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
    editedAt: timestamp('edited_at', { withTimezone: true }),
    /** The message as the source sent it (Discord's message object). */
    raw: jsonb('raw').notNull(),
    /**
     * What gets embedded: the content with mentions and emoji turned into text. Null when the
     * message isn't worth embedding (bots, too short), which also removes its embeddings.
     */
    embedText: text('embed_text'),
    embedTextHash: text('embed_text_hash'),
    /** The normalizer version that wrote embed_text; older rows are redone when it changes. */
    normalizerVersion: integer('normalizer_version').notNull(),
    /**
     * Set when an embedding batch is queued, so the sweep doesn't queue the same text again while
     * it's in flight. Expires after a while in case the batch is lost.
     */
    embedQueuedAt: timestamp('embed_queued_at', { withTimezone: true }),
    embedQueuedHash: text('embed_queued_hash'),
    /** The last embedding of embed_failed_hash failed; the sweep skips it until the text changes. */
    embedFailedAt: timestamp('embed_failed_at', { withTimezone: true }),
    embedFailedHash: text('embed_failed_hash'),
    embedError: text('embed_error'),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex('messages_source_message_idx').on(
      table.source,
      table.sourceMessageId,
    ),
    index('messages_conversation_created_at_idx').on(
      table.source,
      table.conversationId,
      table.createdAt.desc(),
    ),
    index('messages_parent_conversation_idx').on(
      table.source,
      table.parentConversationId,
    ),
    index('messages_reply_to_idx').on(
      table.source,
      table.replyToSourceMessageId,
    ),
    index('messages_normalizer_version_idx').on(table.normalizerVersion),
  ],
);

/** One vector per message per model, so a new model can be filled in next to the current one. */
export const insightsMessageEmbeddings = insightsPgSchema.table(
  'message_embeddings',
  {
    messageId: bigint('message_id', { mode: 'number' })
      .notNull()
      .references(() => insightsMessages.id, { onDelete: 'cascade' }),
    /** As the embeddings worker reports it (name and version). */
    model: text('model').notNull(),
    /** The message's embed_text_hash when this was embedded; a mismatch means it's stale. */
    inputHash: text('input_hash').notNull(),
    // Half precision: half the size of float32 (so more of the index stays in memory) for a
    // negligible change in cosine similarity, smaller than the 8-bit model's own error.
    embedding: halfvec('embedding', {
      dimensions: INSIGHTS_EMBEDDING_DIMENSIONS,
    }).notNull(),
    tokens: integer('tokens').notNull(),
    /** The text was longer than the model's limit, so only its start was embedded. */
    truncated: boolean('truncated').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.messageId, table.model] }),
    index('message_embeddings_embedding_idx').using(
      'hnsw',
      table.embedding.op('halfvec_cosine_ops'),
    ),
  ],
);

export const insightsSchema = {
  conversations: insightsConversations,
  authors: insightsAuthors,
  messages: insightsMessages,
  messageEmbeddings: insightsMessageEmbeddings,
};
