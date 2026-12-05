import { Inject, Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';

import { RedisCacheService } from '@libs/nest-redis-cache';
import { InjectS3, S3Service } from '@libs/nest-s3';
import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import type { RedisValueKey } from '@libs/redis-cache';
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

import { EnvironmentService, PUBLIC_S3_STORE } from '../../config/environment';
import {
  type CachedImageHit,
  JANKTM_REDIS,
  SEARCH_CACHE_TTL_SECONDS,
} from '../../config/redis-keys';

import { searchCacheId } from './search-cache-id';

/** Results, and whether they came from the cache rather than a search just run. */
export type SearchResult<T> = { hits: T[]; cached: boolean };

/** Search over the Discord messages insights-discord-bot indexes. */
@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);

  constructor(
    @Inject(UNIVERSE_DB) private readonly db: UniverseDb,
    private readonly embeddings: EmbeddingsClient,
    /** The browser opens image URLs, so they're signed for the public endpoint. */
    @InjectS3(PUBLIC_S3_STORE) private readonly publicS3: S3Service,
    private readonly cache: RedisCacheService,
    private readonly environmentService: EnvironmentService,
  ) {}

  /**
   * The messages and stretches of conversation closest in meaning to `query` (see SearchMode),
   * each message match with `context` messages on either side. The same search within
   * SEARCH_CACHE_TTL_SECONDS is answered from the cache.
   * @throws EmbeddingTimeoutError when the embeddings worker doesn't answer in time.
   */
  search(params: {
    query: string;
    mode: SearchMode;
    limit: number;
    context: number;
    channelId?: string;
  }): Promise<SearchResult<SearchHit>> {
    return this.cached(JANKTM_REDIS.messageSearch, searchCacheId(params), () =>
      this.searchUncached(params),
    );
  }

  private async searchUncached({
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
   * and presigned URLs for its copies. The same search within SEARCH_CACHE_TTL_SECONDS is answered
   * from the cache, with freshly signed URLs.
   * @throws EmbeddingTimeoutError when the image embeddings worker doesn't answer in time.
   */
  async searchImages(params: {
    query: string;
    limit: number;
    context: number;
    channelId?: string;
  }): Promise<SearchResult<SearchImageHit>> {
    const { hits, cached } = await this.cached(
      JANKTM_REDIS.imageSearch,
      searchCacheId(params),
      () => this.searchImagesUncached(params),
    );
    return {
      hits: await Promise.all(hits.map((hit) => this.signImageHit(hit))),
      cached,
    };
  }

  private async searchImagesUncached({
    query,
    limit,
    context,
    channelId,
  }: {
    query: string;
    limit: number;
    context: number;
    channelId?: string;
  }): Promise<CachedImageHit[]> {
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
    return hits.map((hit) => ({
      image: {
        id: hit.imageId,
        kind: hit.kind,
        width: hit.width,
        height: hit.height,
        masterKey: hit.masterKey,
        thumbKey: hit.thumbKey,
      },
      message: toSearchMessage(hit.message),
      conversation: toSearchConversation(hit.message),
      similarity: hit.similarity,
      before: hit.before.map(toSearchMessage),
      after: hit.after.map(toSearchMessage),
    }));
  }

  private async signImageHit({
    image: { masterKey, thumbKey, ...image },
    ...hit
  }: CachedImageHit): Promise<SearchImageHit> {
    const bucket = this.environmentService.environment.insightsImagesBucket;
    const sign = (key: string) =>
      this.publicS3.getSignedUrl(
        { bucket, key },
        { expiresInSeconds: SEARCH_IMAGE_URL_TTL_SECONDS, inline: true },
      );
    const [url, thumbUrl] = await Promise.all([
      sign(masterKey),
      sign(thumbKey),
    ]);
    return { ...hit, image: { ...image, url, thumbUrl } };
  }

  async channels(): Promise<SearchChannel[]> {
    const channels = await listIndexedChannels(this.db);
    return channels.map(({ id, name, kind }) => ({ id, name, kind }));
  }

  /**
   * Runs `search` unless its results are cached. Redis failing only costs the cache: the search
   * still runs, and its results still go out.
   */
  private async cached<S extends z.ZodType>(
    key: RedisValueKey<S, true>,
    id: string,
    search: () => Promise<z.output<S> & z.input<S>>,
  ): Promise<{ hits: z.output<S>; cached: boolean }> {
    try {
      const hits = await this.cache.get({ key, id });
      if (hits !== undefined) return { hits, cached: true };
    } catch (error) {
      this.logger.warn(`Search cache read failed: ${String(error)}`);
    }

    const hits = await search();
    // Not awaited: the caller shouldn't wait on the cache.
    this.cache
      .set({ key, id, value: hits, ttlSeconds: SEARCH_CACHE_TTL_SECONDS })
      .catch((error: unknown) =>
        this.logger.warn(`Search cache write failed: ${String(error)}`),
      );
    return { hits, cached: false };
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
