import { Inject, Injectable, Logger, Module } from '@nestjs/common';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import { EmbeddingsClient } from '@platform/embeddings-client-nest';
import {
  INSIGHTS_IMAGE_QUERY_INSTRUCTION,
  INSIGHTS_QUERY_INSTRUCTION,
  INSIGHTS_WINDOW_QUERY_INSTRUCTION,
  type InsightsMessage,
  needsWindowVector,
  SEARCH_MODES,
  type SearchMode,
  searchImages,
  searchMessages,
} from '@projects/insights-search';

import { EnvironmentService } from '../config/environment';

import {
  runScript,
  type ScriptArgs,
  stringList,
  UsageError,
} from './run-script';
import { EmbeddingScriptsModule } from './scripts.module';

const USAGE =
  'nx search insights-discord-bot "<query>" [--mode=fused|windows|messages|images] [--limit=<n>] [--context=<n>] [--channel=<id> ...]';

const isSearchMode = (value: unknown): value is SearchMode =>
  SEARCH_MODES.some((mode) => mode === value);

/** The first query can wait behind an indexing batch. */
const QUERY_TIMEOUT_MS = 30_000;

/** For trying out search: embeds a query and prints the closest messages, windows or images. */
@Injectable()
class SearchCommand {
  private readonly logger = new Logger('Search');

  constructor(
    @Inject(UNIVERSE_DB) private readonly db: UniverseDb,
    private readonly embeddings: EmbeddingsClient,
    private readonly environmentService: EnvironmentService,
  ) {}

  async run({ positionals, values }: ScriptArgs): Promise<void> {
    const query = positionals.join(' ').trim();
    if (!query) throw new UsageError('Give a query');
    const limit = Number(values.limit);
    if (!Number.isInteger(limit) || limit < 1) {
      throw new UsageError('--limit must be a positive integer');
    }
    const context = Number(values.context);
    if (!Number.isInteger(context) || context < 0) {
      throw new UsageError('--context must be a whole number');
    }
    const { mode } = values;
    if (mode === 'images') {
      return this.images(query, {
        limit,
        context,
        channelIds: stringList(values.channel),
      });
    }
    if (!isSearchMode(mode)) {
      throw new UsageError(
        `--mode must be one of ${[...SEARCH_MODES, 'images'].join(', ')}`,
      );
    }

    const startedAt = Date.now();
    const timeoutMs = QUERY_TIMEOUT_MS;
    const [embedding, windowEmbedding] = await Promise.all([
      this.embeddings.embedQuery(query, {
        instruction: INSIGHTS_QUERY_INSTRUCTION,
        timeoutMs,
      }),
      needsWindowVector(mode)
        ? this.embeddings.embedQuery(query, {
            instruction: INSIGHTS_WINDOW_QUERY_INSTRUCTION,
            timeoutMs,
          })
        : undefined,
    ]);
    const embeddedAt = Date.now();
    const { embeddingModel } = this.environmentService.environment;
    if (embedding.model !== embeddingModel) {
      this.logger.warn(
        `The worker runs ${embedding.model}, but stored vectors are from ${embeddingModel}`,
      );
    }
    const hits = await searchMessages(this.db, {
      mode,
      vector: embedding.vector,
      windowVector: windowEmbedding?.vector,
      model: embedding.model,
      limit,
      channelIds: stringList(values.channel),
      context,
    });

    for (const hit of hits) {
      console.log(
        `${hit.similarity.toFixed(3)}  ${hit.matchedBy.padEnd(7)}  ${stamp(hit)}  ${where(hit)}  ${hit.authorName}`,
      );
      for (const message of hit.before)
        console.log(`         ${line(message)}`);
      console.log(`       > ${line(hit)}`);
      for (const message of hit.after) console.log(`         ${line(message)}`);
      console.log();
    }
    this.logger.log(
      `${hits.length} results; embedding the query took ${embeddedAt - startedAt}ms, searching ${Date.now() - embeddedAt}ms`,
    );
  }

  /** Prints the closest images, by their copies' keys in the images bucket. */
  private async images(
    query: string,
    options: { limit: number; context: number; channelIds?: string[] },
  ): Promise<void> {
    const startedAt = Date.now();
    const embedding = await this.embeddings.embedQuery(query, {
      instruction: INSIGHTS_IMAGE_QUERY_INSTRUCTION,
      role: 'image',
      timeoutMs: QUERY_TIMEOUT_MS,
    });
    const embeddedAt = Date.now();
    const { imageEmbeddingModel } = this.environmentService.environment;
    if (embedding.model !== imageEmbeddingModel) {
      this.logger.warn(
        `The image worker runs ${embedding.model}, but stored vectors are from ${imageEmbeddingModel}`,
      );
    }
    const hits = await searchImages(this.db, {
      vector: embedding.vector,
      model: embedding.model,
      ...options,
    });

    for (const hit of hits) {
      const { message } = hit;
      console.log(
        `${hit.similarity.toFixed(3)}  ${hit.kind.padEnd(10)}  ${stamp(message)}  ${where(message)}  ${message.authorName}  ${hit.masterKey}`,
      );
      for (const each of hit.before) console.log(`         ${line(each)}`);
      console.log(`       > ${line(message)}`);
      for (const each of hit.after) console.log(`         ${line(each)}`);
      if (message.url) console.log(`         ${message.url}`);
      console.log();
    }
    this.logger.log(
      `${hits.length} results; embedding the query took ${embeddedAt - startedAt}ms, searching ${Date.now() - embeddedAt}ms`,
    );
  }
}

function where(message: InsightsMessage): string {
  const own = message.conversationName ?? message.conversationId;
  return message.parentConversationName
    ? `#${message.parentConversationName} › ${own}`
    : `#${own}`;
}

function stamp(message: InsightsMessage): string {
  return message.createdAt.toISOString().slice(0, 16).replace('T', ' ');
}

function line(message: InsightsMessage): string {
  const reply = message.replyTo
    ? ` (replying to ${message.replyTo.authorName}: "${message.replyTo.text}")`
    : '';
  const text = message.text.replace(/\s+/g, ' ').slice(0, 200);
  return `${message.authorName}${reply}: ${text || '[image]'}`;
}

@Module({ imports: [EmbeddingScriptsModule], providers: [SearchCommand] })
class SearchModule {}

void runScript(
  SearchModule,
  {
    usage: USAGE,
    options: {
      mode: { type: 'string', default: 'fused' },
      limit: { type: 'string', default: '10' },
      context: { type: 'string', default: '0' },
      channel: { type: 'string', multiple: true },
    },
  },
  (app, args) => app.get(SearchCommand).run(args),
);
