import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { type PostgresJsDatabase } from 'drizzle-orm/postgres-js';

import {
  type InsightsImageKind,
  insightsSchema,
} from '@projects/insights-db-schema';
import {
  imageMasterKey,
  imageThumbKey,
} from '@projects/insights-discord-scraper/images';

import { type InsightsMessage, loadMessages } from './messages';
import { freshNearest, nearestNeighbours } from './nearest';
import { byCreatedAt, surroundingIds } from './surrounding';
import { toVectorLiteral } from './vectors';

const { messages, images, imageEmbeddings } = insightsSchema;

/**
 * The instruction every image query is embedded with (`EmbeddingsClient.embedQuery` with role
 * `image`). Images are embedded without one. Changing it changes every query's vector, so keep it
 * fixed.
 */
export const INSIGHTS_IMAGE_QUERY_INSTRUCTION =
  'Retrieve images that match the description';

export const DEFAULT_IMAGE_SEARCH_LIMIT = 30;

export type ImageSearchOptions = {
  /** The query's vector, from the image worker's `embedQuery` with INSIGHTS_IMAGE_QUERY_INSTRUCTION. */
  vector: readonly number[];
  /** The model that made the vector: only that model's stored vectors are compared with it. */
  model: string;
  limit?: number;
  /** Only images in these channels or forums (threads included). */
  channelIds?: string[];
  /** How many messages before and after each image's message to include. Default none. */
  context?: number;
};

export type ImageSearchHit = {
  imageId: number;
  kind: InsightsImageKind;
  /** The source image's size, as Discord gave it; the copies keep its shape. */
  width: number;
  height: number;
  /** Its copies in the images bucket: a WebP of at most 2048px, and a thumbnail of at most 384px. */
  masterKey: string;
  thumbKey: string;
  /** Cosine similarity with the query, from -1 to 1 (higher is closer). */
  similarity: number;
  /** The message it was posted in. */
  message: InsightsMessage;
  /** Messages sent just before it, oldest first. */
  before: InsightsMessage[];
  /** Messages sent just after it, oldest first. */
  after: InsightsMessage[];
};

/**
 * The images closest to a text query, best first. An image posted more than once (the same GIF,
 * a reposted meme) is one result, its closest post; so a search with many reposts near the top
 * can return fewer than `limit`.
 */
export async function searchImages(
  db: PostgresJsDatabase,
  {
    vector,
    model,
    limit = DEFAULT_IMAGE_SEARCH_LIMIT,
    channelIds,
    context = 0,
  }: ImageSearchOptions,
): Promise<ImageSearchHit[]> {
  const distance = sql<number>`${imageEmbeddings.embedding} <=> ${toVectorLiteral(vector)}::halfvec`;
  // Twice the limit, so repeats have room to drop out.
  const rows = await freshNearest(limit * 2, (count) =>
    nearestNeighbours(db, (tx) =>
      tx
        .select({
          imageId: images.id,
          messageId: images.messageId,
          kind: images.kind,
          width: images.width,
          height: images.height,
          objectKey: images.objectKey,
          masterSha256: images.masterSha256,
          distance: distance.mapWith(Number),
          // Not in WHERE, for the same reason as in searchMessages' closestMessages.
          fresh: sql<boolean>`${imageEmbeddings.inputHash} = ${images.masterSha256}`,
        })
        .from(imageEmbeddings)
        .innerJoin(images, eq(images.id, imageEmbeddings.imageId))
        .innerJoin(messages, eq(messages.id, images.messageId))
        .where(
          and(
            eq(imageEmbeddings.model, model),
            channelIds?.length
              ? or(
                  inArray(messages.conversationId, channelIds),
                  inArray(messages.parentConversationId, channelIds),
                )
              : undefined,
          ),
        )
        .orderBy(distance)
        .limit(count),
    ),
  );

  const seen = new Set<string | null>();
  const unique = rows
    .filter((row) => {
      if (seen.has(row.masterSha256)) return false;
      seen.add(row.masterSha256);
      return true;
    })
    .slice(0, limit);
  if (unique.length === 0) return [];

  const messageIds = [...new Set(unique.map((row) => row.messageId))];
  const neighbors =
    context > 0 ? await surroundingIds(db, messageIds, context) : [];
  const loaded = new Map(
    (
      await loadMessages(db, [
        ...messageIds,
        ...neighbors.map((neighbor) => neighbor.messageId),
      ])
    ).map((message) => [message.messageId, message]),
  );

  const hits: ImageSearchHit[] = [];
  for (const row of unique) {
    const message = loaded.get(row.messageId);
    // Deleted between the queries.
    if (!message) continue;
    const around = neighbors
      .filter((neighbor) => neighbor.hitId === row.messageId)
      .map((neighbor) => loaded.get(neighbor.messageId))
      .filter((each): each is InsightsMessage => each !== undefined)
      .sort(byCreatedAt);
    hits.push({
      imageId: row.imageId,
      kind: row.kind,
      width: row.width,
      height: row.height,
      masterKey: imageMasterKey(row.objectKey),
      thumbKey: imageThumbKey(row.objectKey),
      similarity: 1 - row.distance,
      message,
      before: around.filter((each) => byCreatedAt(each, message) < 0),
      after: around.filter((each) => byCreatedAt(each, message) > 0),
    });
  }
  return hits;
}
