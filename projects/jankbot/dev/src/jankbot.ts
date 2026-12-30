import {
  type Convex,
  type External,
  type Garage,
  type Postgres,
  type Redis,
  type SchemaEnv,
  type Service,
  type Stack,
  unset,
} from '@libs/stack';
import type { AnalyticsService } from '@platform/stack-constructs';

// Type-only, so the stack checks the env against the apps' schemas without loading their code.
/* eslint-disable @nx/enforce-module-boundaries */
import type { environmentSchema as coreSchema } from '../../core/src/config/environment';
import type { environmentSchema as gatewaySchema } from '../../gateway/src/config/environment';
import type { environmentSchema as stitcherSchema } from '../../stitcher/src/config/environment';
/* eslint-enable @nx/enforce-module-boundaries */

/** Where core uploads utterances and the stitcher writes compilations and clips. */
export const RECORDINGS_BUCKET = 'jankbot-recordings';

/** The one voice bot: the primary gateway, which owns the slash commands. */
export const VOICE_BOT = 'Dev';

export interface JankbotDeps {
  postgres: Postgres;
  /** Shared by every part of jankbot and the transcription worker. */
  redis: Redis;
  /** Has `RECORDINGS_BUCKET`. */
  s3: Garage;
  analytics: AnalyticsService;
  /** For the phrases and their counts. */
  convex: Convex;
  /** Must match `RUBY_CONVEX_SECRET` on `convex`. */
  rubySecret: string;
  /** The bot's token, which core uses over HTTP and the gateway to connect. */
  token: External<'DISCORD_TOKEN'>;
  /** Servers to register the slash commands in, which is instant rather than up to an hour. */
  devGuildIds: External<'DISCORD_DEV_GUILD_IDS'>;
}

/** jankbot-core, one primary jankbot-gateway (`VOICE_BOT`) and jankbot-stitcher. */
export function jankbot(
  s: Stack,
  {
    postgres,
    redis,
    s3,
    analytics,
    convex,
    rubySecret,
    token,
    devGuildIds,
  }: JankbotDeps,
): { core: Service; gateway: Service; stitcher: Service } {
  if (!s3.buckets.includes(RECORDINGS_BUCKET)) {
    throw new Error(`jankbot: ${s3.name} has no ${RECORDINGS_BUCKET} bucket`);
  }

  const corePort = s.port(3003);
  const core = s.serve('jankbot-core', {
    port: corePort,
    env: (): SchemaEnv<typeof coreSchema, 'PORT'> => ({
      PORT: corePort.value,
      ...postgres.env(),
      ...redis.env(),
      ...s3.env(),
      ...analytics.env(),
      ...token.env(),
      ...devGuildIds.env(),
      VOICE_BOTS: VOICE_BOT,
      CONVEX_URL: convex.url,
      RUBY_CONVEX_SECRET: rubySecret,
      RECORDINGS_S3_BUCKET: RECORDINGS_BUCKET,
      // a deployed environment's env file can still have these, though nothing reads them
      ...unset(
        'CONVEX_SITE_URL',
        'TRANSCRIPTION_SERVICE_API_TOKEN',
        'TRANSCRIPTION_SERVICE_URL',
      ),
    }),
  });

  const gatewayPort = s.port(3004);
  const gateway = s.serve('jankbot-gateway', {
    port: gatewayPort,
    env: (): SchemaEnv<typeof gatewaySchema, 'PORT'> => ({
      PORT: gatewayPort.value,
      ...redis.env(),
      ...analytics.env(),
      ...token.env(),
      ROLE: 'primary',
      NAME: VOICE_BOT,
      // the default, since a deployed environment's env file can have its own
      VOICE_IDLE_TIMEOUT_MS: 300_000,
    }),
  });

  const stitcherPort = s.port(3007);
  const stitcher = s.serve('jankbot-stitcher', {
    port: stitcherPort,
    env: (): SchemaEnv<typeof stitcherSchema, 'PORT'> => ({
      PORT: stitcherPort.value,
      ...postgres.env(),
      ...redis.env(),
      ...s3.env(),
      ...analytics.env(),
      RECORDINGS_S3_BUCKET: RECORDINGS_BUCKET,
      // a deployed environment's env file can still have these, though nothing reads them
      ...unset('DISCORD_TOKEN', 'DISCORD_DEV_GUILD_IDS'),
    }),
  });

  return { core, gateway, stitcher };
}
