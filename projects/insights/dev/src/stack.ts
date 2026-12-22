import { defineStack } from '@libs/stack';
import {
  analyticsService,
  backupsWorker,
  convexDeploymentEnv,
  convexFunctions,
  convexLogs,
  createAccount,
  embeddingsWorker,
  ffmpegWorker,
  migrations,
  type SeedAccount,
} from '@platform/stack-constructs';
import {
  JANKTM_BUCKETS,
  janktmService,
  janktmWeb,
  webOrigin,
} from '@projects/janktm-dev';

import { discordBot } from './discord-bot';

const ALICE: SeedAccount = {
  email: 'alice@example.com',
  password: 'alice-password',
  displayName: 'Alice',
  apps: ['janktm'],
};

/**
 * insights-discord-bot on fresh stores, indexing the channels you give it with a Discord bot of
 * your own, and janktm (whose search reads the index) to search them. Seeded with an account to
 * search as, and the channels' history.
 */
export default defineStack('insights', (s) => {
  const postgres = s.postgres();
  const redis = s.redis();
  const s3 = s.garage({ buckets: Object.values(JANKTM_BUCKETS) });
  const convex = s.convex({ env: convexDeploymentEnv });

  const token = s.external('DISCORD_TOKEN', {
    from: 'STACK_INSIGHTS_DISCORD_TOKEN',
    for: 'a Discord bot of your own for insights, with the Message Content and Server Members intents (not a deployed one: two connections with one token both answer)',
    required: true,
  });
  const channels = s.external('CHANNEL_IDS', {
    from: 'STACK_INSIGHTS_CHANNEL_IDS',
    for: 'the channels to index and backfill, comma-separated, in servers the bot is in',
  });

  migrations(s, { postgres });
  convexFunctions(s, convex);
  convexLogs(s, convex);

  // janktm's album needs these as well as its search
  ffmpegWorker(s, { redis, s3 });
  backupsWorker(s, {
    redis,
    s3,
    postgres,
    backupBuckets: [JANKTM_BUCKETS.backups],
  });
  const text = embeddingsWorker(s, { redis, s3, role: 'text' });
  const image = embeddingsWorker(s, { redis, s3, role: 'image' });
  const analytics = analyticsService(s, { postgres });

  const bot = discordBot(s, {
    postgres,
    redis,
    s3,
    imagesBucket: JANKTM_BUCKETS.insightsImages,
    analytics,
    token,
    embeddingModel: text.model,
    imageEmbeddingModel: image.model,
  });

  const webPort = s.port(4203);
  const origins = () => [webOrigin(webPort)];
  s3.cors(JANKTM_BUCKETS.incoming, origins);
  const service = janktmService(s, {
    postgres,
    redis,
    s3,
    analytics,
    convex,
    webOrigins: origins,
  });
  janktmWeb(s, {
    port: webPort,
    service,
    convex,
    info: () => ({ [ALICE.email]: ALICE.password }),
  });

  s.seed('seed', async ({ log, run }) => {
    await createAccount(convex, ALICE);
    log(`account: ${ALICE.email}, to search in janktm-web`);

    const ids = (channels.value ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    if (ids.length === 0) {
      log('no channels to index: set STACK_INSIGHTS_CHANNEL_IDS');
      return;
    }
    for (const id of ids) {
      await run('insights-discord-bot', 'channels', {
        env: bot.env,
        args: () => ['add', id],
      });
    }
    // the running bot's sweep embeds what this stores
    await run('insights-discord-bot', 'backfill', { env: bot.env });
    log(`indexed ${ids.length} channels; their vectors and images follow`);
  });
});
