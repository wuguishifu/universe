import { Inject, Injectable } from '@nestjs/common';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import { EmbeddingsClient } from '@platform/embeddings-client-nest';
import {
  INSIGHTS_QUERY_INSTRUCTION,
  INSIGHTS_WINDOW_QUERY_INSTRUCTION,
  type InsightsMessage,
  listIndexedChannels,
  needsWindowVector,
  searchMessages,
} from '@projects/insights-search';
import type {
  SearchChannel,
  SearchHit,
  SearchMessage,
  SearchMode,
} from '@projects/janktm-contracts';

/** Search over the Discord messages insights-discord-bot indexes. */
@Injectable()
export class SearchService {
  constructor(
    @Inject(UNIVERSE_DB) private readonly db: UniverseDb,
    private readonly embeddings: EmbeddingsClient,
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
      conversation: {
        id: hit.conversationId,
        name: hit.conversationName,
        parentId: hit.parentConversationId,
        parentName: hit.parentConversationName,
      },
      similarity: hit.similarity,
      matchedBy: hit.matchedBy,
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
