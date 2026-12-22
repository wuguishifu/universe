import type {
  External,
  Garage,
  Postgres,
  Redis,
  SchemaEnv,
  Service,
  Stack,
} from '@libs/stack';
import type { AnalyticsService } from '@platform/stack-constructs';

// Type-only, so the stack checks the env against the app's schema without loading its code.
// eslint-disable-next-line @nx/enforce-module-boundaries
import type { environmentSchema } from '../../discord-bot/src/config/environment';

export interface DiscordBotDeps {
  /** The `insights` schema. */
  postgres: Postgres;
  /** Shared with both embeddings workers, whose flows it starts. */
  redis: Redis;
  /** Has `imagesBucket`. */
  s3: Garage;
  /** Where it copies the images it indexes, which janktm's image search signs URLs for. */
  imagesBucket: string;
  analytics: AnalyticsService;
  /** Its own Discord application's token. */
  token: External<'DISCORD_TOKEN'>;
  /** The models the embeddings workers report, which it tags vectors with. */
  embeddingModel: string;
  imageEmbeddingModel: string;
}

export interface DiscordBot {
  service: Service;
  /** Its env, which its `channels` and `backfill` scripts read too. */
  env: () => SchemaEnv<typeof environmentSchema>;
}

/** insights-discord-bot, indexing the whitelisted channels of the servers its bot is in. */
export function discordBot(
  s: Stack,
  {
    postgres,
    redis,
    s3,
    imagesBucket,
    analytics,
    token,
    embeddingModel,
    imageEmbeddingModel,
  }: DiscordBotDeps,
): DiscordBot {
  const port = s.port(3015);
  const env = (): SchemaEnv<typeof environmentSchema> => ({
    ...postgres.env(),
    ...redis.env(),
    ...s3.env(),
    ...analytics.env(),
    ...token.env(),
    EMBEDDING_MODEL: embeddingModel,
    IMAGE_EMBEDDING_MODEL: imageEmbeddingModel,
    IMAGES_BUCKET: imagesBucket,
  });
  const service = s.serve('insights-discord-bot', {
    port,
    env: () => ({ PORT: port.value, ...env() }),
  });
  return { service, env };
}
