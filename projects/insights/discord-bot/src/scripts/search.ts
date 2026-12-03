import { Inject, Injectable, Logger, Module } from '@nestjs/common';

import { UNIVERSE_DB, type UniverseDb } from '@libs/nest-universe-db';
import { EmbeddingsClient } from '@platform/embeddings-client-nest';
import {
  INSIGHTS_QUERY_INSTRUCTION,
  INSIGHTS_WINDOW_QUERY_INSTRUCTION,
  needsWindowVector,
  SEARCH_MODES,
  type SearchMode,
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
  'nx search insights-discord-bot "<query>" [--mode=fused|windows|messages] [--limit=<n>] [--context=<n>] [--channel=<id> ...]';

const isSearchMode = (value: unknown): value is SearchMode =>
  SEARCH_MODES.some((mode) => mode === value);

/** For trying out search: embeds a query and prints the closest messages and windows. */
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
    if (!isSearchMode(mode)) {
      throw new UsageError(`--mode must be one of ${SEARCH_MODES.join(', ')}`);
    }

    const startedAt = Date.now();
    // The first query can wait behind an indexing batch.
    const timeoutMs = 30_000;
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
      const where = hit.parentConversationName
        ? `#${hit.parentConversationName} › ${hit.conversationName ?? hit.conversationId}`
        : `#${hit.conversationName ?? hit.conversationId}`;
      console.log(
        `${hit.similarity.toFixed(3)}  ${hit.matchedBy.padEnd(7)}  ${hit.createdAt.toISOString().slice(0, 16).replace('T', ' ')}  ${where}  ${hit.authorName}`,
      );
      const line = (message: {
        authorName: string;
        text: string;
        replyTo: { authorName: string; text: string } | null;
      }) =>
        `${message.authorName}${message.replyTo ? ` (replying to ${message.replyTo.authorName}: "${message.replyTo.text}")` : ''}: ${message.text.replace(/\s+/g, ' ').slice(0, 200)}`;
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
