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

/**
 * Every image_embeddings vector has this many dimensions (the image model's full size). Image
 * vectors are in their own space, so they're never compared with message or window vectors.
 */
export const INSIGHTS_IMAGE_EMBEDDING_DIMENSIONS = 2048;

/**
 * - `attachment`: an image file sent with the message.
 * - `gif_embed`: a GIF a link unfurled into (Tenor and the like), by its still thumbnail.
 */
export const INSIGHTS_IMAGE_KINDS = ['attachment', 'gif_embed'] as const;
export type InsightsImageKind = (typeof INSIGHTS_IMAGE_KINDS)[number];

/**
 * Metadata of a message's attachments. The files themselves aren't kept, except a copy of each
 * image (insights.images).
 */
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
    /**
     * The earliest message time whose windows (insights.windows) need redoing, or null when they're
     * current. Set in the same transaction as the message change; the windower redoes the
     * conversation from the session holding this time onward, then clears it.
     */
    windowsDirtyFrom: timestamp('windows_dirty_from', { withTimezone: true }),
    /**
     * Bumped whenever windows_dirty_from is set, so the windower only clears a marker nothing has
     * touched since it read it (a message stored mid-run may not move windows_dirty_from earlier).
     */
    windowsDirtySeq: bigint('windows_dirty_seq', { mode: 'number' })
      .notNull()
      .default(0),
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
     * The image extractor version that wrote its insights.images rows; older rows (0: never) are
     * redone on startup.
     */
    imageExtractorVersion: integer('image_extractor_version')
      .notNull()
      .default(0),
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
    index('messages_image_extractor_version_idx').on(
      table.imageExtractorVersion,
    ),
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

/**
 * Consecutive messages of one conversation, embedded together so a search can match meaning spread
 * over several messages. Derived from insights.messages by the bot's windower and redone whenever
 * the messages change; see `windows.ts` in insights-discord-scraper for how they're cut. A window's
 * messages are the conversation's messages from its first to its last.
 */
export const insightsWindows = insightsPgSchema.table(
  'windows',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    source: text('source', { enum: INSIGHTS_SOURCES }).notNull(),
    conversationId: text('conversation_id').notNull(),
    /** For a window in a thread, the thread's channel or forum. */
    parentConversationId: text('parent_conversation_id'),
    // Deleting either end drops the window; the windower rebuilds what's left from the dirty marker.
    firstMessageId: bigint('first_message_id', { mode: 'number' })
      .notNull()
      .references(() => insightsMessages.id, { onDelete: 'cascade' }),
    lastMessageId: bigint('last_message_id', { mode: 'number' })
      .notNull()
      .references(() => insightsMessages.id, { onDelete: 'cascade' }),
    firstCreatedAt: timestamp('first_created_at', {
      withTimezone: true,
    }).notNull(),
    lastCreatedAt: timestamp('last_created_at', {
      withTimezone: true,
    }).notNull(),
    /** The messages it shows (bots and empty messages aren't). */
    messageCount: integer('message_count').notNull(),
    /**
     * Hit its size limit, so only an edit can change it. An incomplete window (its session's last)
     * isn't embedded until its session has been quiet for the session gap.
     */
    complete: boolean('complete').notNull(),
    /** The transcript that gets embedded. */
    embedText: text('embed_text').notNull(),
    embedTextHash: text('embed_text_hash').notNull(),
    /** The windower version that cut it; conversations with older windows are redone. */
    windowerVersion: integer('windower_version').notNull(),
    /** As on insights.messages. */
    embedQueuedAt: timestamp('embed_queued_at', { withTimezone: true }),
    embedQueuedHash: text('embed_queued_hash'),
    embedFailedAt: timestamp('embed_failed_at', { withTimezone: true }),
    embedFailedHash: text('embed_failed_hash'),
    embedError: text('embed_error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    // Windows of a conversation never start at the same message.
    uniqueIndex('windows_first_message_idx').on(table.firstMessageId),
    index('windows_last_message_idx').on(table.lastMessageId),
    index('windows_conversation_last_created_at_idx').on(
      table.source,
      table.conversationId,
      table.lastCreatedAt,
    ),
    index('windows_parent_conversation_idx').on(
      table.source,
      table.parentConversationId,
    ),
  ],
);

/** One vector per window per model, like message_embeddings. */
export const insightsWindowEmbeddings = insightsPgSchema.table(
  'window_embeddings',
  {
    windowId: bigint('window_id', { mode: 'number' })
      .notNull()
      .references(() => insightsWindows.id, { onDelete: 'cascade' }),
    model: text('model').notNull(),
    /** The window's embed_text_hash when this was embedded; a mismatch means it's stale. */
    inputHash: text('input_hash').notNull(),
    embedding: halfvec('embedding', {
      dimensions: INSIGHTS_EMBEDDING_DIMENSIONS,
    }).notNull(),
    tokens: integer('tokens').notNull(),
    truncated: boolean('truncated').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.windowId, table.model] }),
    index('window_embeddings_embedding_idx').using(
      'hnsw',
      table.embedding.op('halfvec_cosine_ops'),
    ),
  ],
);

/**
 * Images in messages, for image search. Derived from each message (its attachments and GIF embeds)
 * when it's stored; see `images.ts` in insights-discord-scraper for which count. The bot copies
 * each one to S3 (a normalized master and a thumbnail, under `object_key`), since Discord's
 * attachment URLs expire, then embeds the master.
 */
export const insightsImages = insightsPgSchema.table(
  'images',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    messageId: bigint('message_id', { mode: 'number' })
      .notNull()
      .references(() => insightsMessages.id, { onDelete: 'cascade' }),
    /** The attachment's ID, or `embed-<index>` for a GIF embed. */
    sourceImageId: text('source_image_id').notNull(),
    kind: text('kind', { enum: INSIGHTS_IMAGE_KINDS }).notNull(),
    /**
     * Where it's downloaded from: an attachment's Discord URL (refreshed before each download, as
     * they expire) or the embed's thumbnail URL.
     */
    sourceUrl: text('source_url').notNull(),
    width: integer('width').notNull(),
    height: integer('height').notNull(),
    contentType: text('content_type'),
    /** The copies' key prefix: `<object_key>/master.webp` and `<object_key>/thumb.webp`. */
    objectKey: text('object_key').notNull(),
    /** Set once copied. Its embeddings' input_hash; a new copy means re-embedding. */
    masterSha256: text('master_sha256'),
    copiedAt: timestamp('copied_at', { withTimezone: true }),
    /** As embed_queued_at on messages, for the copy. */
    copyQueuedAt: timestamp('copy_queued_at', { withTimezone: true }),
    /** Copying failed for a reason retrying won't fix (gone, or not an image); it isn't retried. */
    copyFailedAt: timestamp('copy_failed_at', { withTimezone: true }),
    copyError: text('copy_error'),
    /** As on insights.messages, with master_sha256 as the input. */
    embedQueuedAt: timestamp('embed_queued_at', { withTimezone: true }),
    embedQueuedHash: text('embed_queued_hash'),
    embedFailedAt: timestamp('embed_failed_at', { withTimezone: true }),
    embedFailedHash: text('embed_failed_hash'),
    embedError: text('embed_error'),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex('images_message_source_image_idx').on(
      table.messageId,
      table.sourceImageId,
    ),
    // The copy step looks for these.
    index('images_uncopied_idx')
      .on(table.id)
      .where(sql`${table.copiedAt} is null and ${table.copyFailedAt} is null`),
  ],
);

/** One vector per image per model, like message_embeddings. */
export const insightsImageEmbeddings = insightsPgSchema.table(
  'image_embeddings',
  {
    imageId: bigint('image_id', { mode: 'number' })
      .notNull()
      .references(() => insightsImages.id, { onDelete: 'cascade' }),
    /** As the image embeddings worker reports it (name, version and pixel limit). */
    model: text('model').notNull(),
    /** The image's master_sha256 when this was embedded; a mismatch means it's stale. */
    inputHash: text('input_hash').notNull(),
    embedding: halfvec('embedding', {
      dimensions: INSIGHTS_IMAGE_EMBEDDING_DIMENSIONS,
    }).notNull(),
    /** Visual tokens the model read. */
    tokens: integer('tokens').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.imageId, table.model] }),
    index('image_embeddings_embedding_idx').using(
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
  windows: insightsWindows,
  windowEmbeddings: insightsWindowEmbeddings,
  images: insightsImages,
  imageEmbeddings: insightsImageEmbeddings,
};
