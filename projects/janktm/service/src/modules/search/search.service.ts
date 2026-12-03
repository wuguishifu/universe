import { Inject, Injectable } from '@nestjs/common';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import { EmbeddingsClient } from '@platform/embeddings-client-nest';
import {
  INSIGHTS_QUERY_INSTRUCTION,
  type InsightsMessage,
  listIndexedChannels,
  searchMessages,
} from '@projects/insights-search';
import type {
  SearchChannel,
  SearchHit,
  SearchMessage,
} from '@projects/janktm-contracts';

/** Search over the Discord messages insights-discord-bot indexes. */
@Injectable()
export class SearchService {
  constructor(
    @Inject(UNIVERSE_DB) private readonly db: UniverseDb,
    private readonly embeddings: EmbeddingsClient,
  ) {}

  /**
   * The messages closest in meaning to `query`, each with `context` messages on either side.
   * @throws EmbeddingTimeoutError when the embeddings worker doesn't answer in time.
   */
  async search({
    query,
    limit,
    context,
    channelId,
  }: {
    query: string;
    limit: number;
    context: number;
    channelId?: string;
  }): Promise<SearchHit[]> {
    const { vector, model } = await this.embeddings.embedQuery(query, {
      instruction: INSIGHTS_QUERY_INSTRUCTION,
    });
    const hits = await searchMessages(this.db, {
      vector,
      model,
      limit,
      context,
      channelIds: channelId ? [channelId] : undefined,
    });
    return hits.map((hit) => ({
      message: toSearchMessage(hit),
      conversation: {
        id: hit.conversationId,
        name: hit.conversationName,
        parentId: hit.parentConversationId,
        parentName: hit.parentConversationName,
      },
      similarity: hit.similarity,
      before: hit.before.map(toSearchMessage),
      after: hit.after.map(toSearchMessage),
    }));
  }

  async channels(): Promise<SearchChannel[]> {
    const channels = await listIndexedChannels(this.db);
    return channels.map(({ id, name, kind }) => ({ id, name, kind }));
  }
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
    createdAt: message.createdAt.getTime(),
    editedAt: message.editedAt?.getTime() ?? null,
    url: message.url,
  };
}
