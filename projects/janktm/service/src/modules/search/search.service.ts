import { Inject, Injectable } from '@nestjs/common';

import { S3Service } from '@libs/nest-s3';
import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import { EmbeddingsClient } from '@platform/embeddings-client-nest';
import {
  INSIGHTS_IMAGE_QUERY_INSTRUCTION,
  INSIGHTS_QUERY_INSTRUCTION,
  INSIGHTS_WINDOW_QUERY_INSTRUCTION,
  type InsightsMessage,
  listIndexedChannels,
  needsWindowVector,
  searchImages,
  searchMessages,
} from '@projects/insights-search';
import {
  SEARCH_IMAGE_URL_TTL_SECONDS,
  type SearchChannel,
  type SearchHit,
  type SearchImageHit,
  type SearchMessage,
  type SearchMode,
} from '@projects/janktm-contracts';

import { EnvironmentService } from '../../config/environment';

/** Search over the Discord messages insights-discord-bot indexes. */
@Injectable()
export class SearchService {
  constructor(
    @Inject(UNIVERSE_DB) private readonly db: UniverseDb,
    private readonly embeddings: EmbeddingsClient,
    private readonly s3: S3Service,
    private readonly environmentService: EnvironmentService,
  ) {}

  /**
   * The messages and stretches of conversation closest in meaning to `query` (see SearchMode),
   * each message match with `context` messages on either side.
   * @throws EmbeddingTimeoutError when the embeddings worker doesn't answer in time.
   */
  async search({
    query,
    mode,
    limit,
    context,
    channelId,
  }: {
    query: string;
    mode: SearchMode;
    limit: number;
    context: number;
    channelId?: string;
  }): Promise<SearchHit[]> {
    const [message, window] = await Promise.all([
      this.embeddings.embedQuery(query, {
        instruction: INSIGHTS_QUERY_INSTRUCTION,
      }),
      needsWindowVector(mode)
        ? this.embeddings.embedQuery(query, {
            instruction: INSIGHTS_WINDOW_QUERY_INSTRUCTION,
          })
        : undefined,
    ]);
    const hits = await searchMessages(this.db, {
      mode,
      vector: message.vector,
      windowVector: window?.vector,
      model: message.model,
      limit,
      context,
      channelIds: channelId ? [channelId] : undefined,
    });
    return hits.map((hit) => ({
      message: toSearchMessage(hit),
      conversation: toSearchConversation(hit),
      similarity: hit.similarity,
      matchedBy: hit.matchedBy,
      before: hit.before.map(toSearchMessage),
      after: hit.after.map(toSearchMessage),
    }));
  }

  /**
   * The images closest to `query`, each with its message and `context` messages on either side,
   * and presigned URLs for its copies.
   * @throws EmbeddingTimeoutError when the image embeddings worker doesn't answer in time.
   */
  async searchImages({
    query,
    limit,
    context,
    channelId,
  }: {
    query: string;
    limit: number;
    context: number;
    channelId?: string;
  }): Promise<SearchImageHit[]> {
    const embedding = await this.embeddings.embedQuery(query, {
      instruction: INSIGHTS_IMAGE_QUERY_INSTRUCTION,
      role: 'image',
    });
    const hits = await searchImages(this.db, {
      vector: embedding.vector,
      model: embedding.model,
      limit,
      context,
      channelIds: channelId ? [channelId] : undefined,
    });
    const bucket = this.environmentService.environment.insightsImagesBucket;
    const sign = (key: string) =>
      this.s3.getSignedUrl(
        { bucket, key },
        { expiresInSeconds: SEARCH_IMAGE_URL_TTL_SECONDS, inline: true },
      );
    return Promise.all(
      hits.map(async (hit) => {
        const [url, thumbUrl] = await Promise.all([
          sign(hit.masterKey),
          sign(hit.thumbKey),
        ]);
        return {
          image: {
            id: hit.imageId,
            kind: hit.kind,
            width: hit.width,
            height: hit.height,
            url,
            thumbUrl,
          },
          message: toSearchMessage(hit.message),
          conversation: toSearchConversation(hit.message),
          similarity: hit.similarity,
          before: hit.before.map(toSearchMessage),
          after: hit.after.map(toSearchMessage),
        };
      }),
    );
  }

  async channels(): Promise<SearchChannel[]> {
    const channels = await listIndexedChannels(this.db);
    return channels.map(({ id, name, kind }) => ({ id, name, kind }));
  }
}

function toSearchConversation(
  message: InsightsMessage,
): SearchHit['conversation'] {
  return {
    id: message.conversationId,
    name: message.conversationName,
    parentId: message.parentConversationId,
    parentName: message.parentConversationName,
  };
}

function toSearchMessage(message: InsightsMessage): SearchMessage {
  return {
    id: message.sourceMessageId,
    authorId: message.authorId,
    authorName: message.authorName,
    authorIsBot: message.authorIsBot,
    text: message.text,
    attachments: message.attachments.map(({ filename, contentType, url }) => ({
      filename,
      contentType,
      url,
    })),
    replyToId: message.replyToSourceMessageId,
    replyTo: message.replyTo && {
      id: message.replyTo.sourceMessageId,
      authorName: message.replyTo.authorName,
      text: message.replyTo.text,
    },
    createdAt: message.createdAt.getTime(),
    editedAt: message.editedAt?.getTime() ?? null,
    url: message.url,
  };
}
