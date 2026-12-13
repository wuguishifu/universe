import { z } from 'zod';

import { errorSchema } from '@libs/photos-library-contracts';

import { c } from '../contract';

export const MAX_SEARCH_LIMIT = 50;
export const MAX_SEARCH_CONTEXT = 10;
/** How long an image result's URLs work for. */
export const SEARCH_IMAGE_URL_TTL_SECONDS = 60 * 60;

/**
 * - `messages`: single messages closest to the query.
 * - `windows`: stretches of conversation closest to the query.
 * - `fused`: both, merged by rank: exact one-line matches and whole exchanges.
 */
export const SEARCH_MODES = ['fused', 'windows', 'messages'] as const;
export type SearchMode = (typeof SEARCH_MODES)[number];

export const searchMessagesQuerySchema = z.object({
  /** What to look for, in plain words: results are ranked by meaning, not by matching words. */
  q: z.string().trim().min(1).max(500),
  limit: z.coerce.number().int().min(1).max(MAX_SEARCH_LIMIT).default(20),
  /**
   * Messages to include before and after each message result, from the same channel or thread. A
   * result found by its conversation window shows that window instead.
   */
  context: z.coerce.number().int().min(0).max(MAX_SEARCH_CONTEXT).default(3),
  mode: z.enum(SEARCH_MODES).default('fused'),
  /** Only this channel or forum (its threads included), from `channels`. */
  channelId: z.string().min(1).optional(),
});
export type SearchMessagesQuery = z.input<typeof searchMessagesQuerySchema>;

export const searchMessageSchema = z.object({
  /** The message's ID at its source (Discord's). */
  id: z.string(),
  authorId: z.string(),
  /** As it was when the message was stored. */
  authorName: z.string(),
  authorIsBot: z.boolean(),
  /** The content with mentions as names and custom emoji as `:name:`. Can be empty (attachments only). */
  text: z.string(),
  attachments: z.array(
    z.object({
      filename: z.string(),
      contentType: z.string().nullable(),
      url: z.string(),
    }),
  ),
  /** The ID of the message this one replies to, if any. */
  replyToId: z.string().nullable(),
  /** The message it replies to, quoted (its text cut short), when that message is stored. */
  replyTo: z
    .object({ id: z.string(), authorName: z.string(), text: z.string() })
    .nullable(),
  /** Epoch milliseconds. */
  createdAt: z.number(),
  editedAt: z.number().nullable(),
  /** The message in Discord. */
  url: z.string().nullable(),
});
export type SearchMessage = z.infer<typeof searchMessageSchema>;

export const searchConversationSchema = z.object({
  /** The channel or thread the message is in. */
  id: z.string(),
  name: z.string().nullable(),
  /** For a thread, its channel or forum. */
  parentId: z.string().nullable(),
  parentName: z.string().nullable(),
});

export const searchHitSchema = z.object({
  message: searchMessageSchema,
  conversation: searchConversationSchema,
  /**
   * Cosine similarity with the query, from -1 to 1 (higher is closer): the message's, or for a
   * result found only by its window, the window's.
   */
  similarity: z.number(),
  /**
   * What found it: the message itself, a window of conversation it's in (then `before` and `after`
   * are the rest of that window), or both.
   */
  matchedBy: z.enum(['message', 'window', 'both']),
  /** Oldest first. */
  before: z.array(searchMessageSchema),
  /** Oldest first. */
  after: z.array(searchMessageSchema),
});
export type SearchHit = z.infer<typeof searchHitSchema>;

export const searchImagesQuerySchema = z.object({
  /** What the image shows, in plain words. */
  q: z.string().trim().min(1).max(500),
  limit: z.coerce.number().int().min(1).max(MAX_SEARCH_LIMIT).default(30),
  /** Messages to include before and after each image's message, from the same channel or thread. */
  context: z.coerce.number().int().min(0).max(MAX_SEARCH_CONTEXT).default(2),
  /** Only this channel or forum (its threads included), from `channels`. */
  channelId: z.string().min(1).optional(),
});
export type SearchImagesQuery = z.input<typeof searchImagesQuerySchema>;

export const searchImageSchema = z.object({
  id: z.number().int(),
  /** An attachment, or the still of a GIF a link unfurled into. */
  kind: z.enum(['attachment', 'gif_embed']),
  /** The original's size; both URLs keep its shape. */
  width: z.number().int(),
  height: z.number().int(),
  /**
   * Presigned WebP URLs, good for SEARCH_IMAGE_URL_TTL_SECONDS: the image at most 2048px on its
   * longest side (a GIF's first frame), and a thumbnail at most 384px.
   */
  url: z.string(),
  thumbUrl: z.string(),
});
export type SearchImage = z.infer<typeof searchImageSchema>;

export const searchImageHitSchema = z.object({
  image: searchImageSchema,
  /** The message it was posted in. */
  message: searchMessageSchema,
  conversation: searchConversationSchema,
  /** Cosine similarity with the query, from -1 to 1 (higher is closer). */
  similarity: z.number(),
  /** Oldest first. */
  before: z.array(searchMessageSchema),
  /** Oldest first. */
  after: z.array(searchMessageSchema),
});
export type SearchImageHit = z.infer<typeof searchImageHitSchema>;

export const searchChannelSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['channel', 'forum']),
});
export type SearchChannel = z.infer<typeof searchChannelSchema>;

/**
 * Semantic search over the Discord messages insights indexes. Called on behalf of a signed-in user:
 * `Authorization: Bearer <Convex Auth JWT>`, and a 403 without a `janktm` grant.
 */
export const searchRouter = c.router(
  {
    messages: {
      method: 'GET',
      path: '/messages',
      description:
        'Discord messages closest in meaning to `q`, closest first, each with the messages around it.',
      query: searchMessagesQuerySchema,
      responses: {
        200: z.object({ hits: z.array(searchHitSchema) }),
        // The embeddings worker didn't answer in time.
        503: errorSchema,
      },
    },
    images: {
      method: 'GET',
      path: '/images',
      description:
        'Images posted in Discord that are closest to `q`, closest first, each with its message and the messages around it. An image posted more than once is one result.',
      query: searchImagesQuerySchema,
      responses: {
        200: z.object({ hits: z.array(searchImageHitSchema) }),
        // The image embeddings worker didn't answer in time.
        503: errorSchema,
      },
    },
    channels: {
      method: 'GET',
      path: '/channels',
      description: 'The channels and forums whose messages are searchable.',
      responses: {
        200: z.object({ channels: z.array(searchChannelSchema) }),
      },
    },
  },
  {
    pathPrefix: '/search',
    commonResponses: {
      400: errorSchema,
      401: errorSchema,
      403: errorSchema,
    },
  },
);
