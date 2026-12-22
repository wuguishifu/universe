import { defineStack } from '@libs/stack';
import {
  analyticsService,
  convexDeploymentEnv,
  convexFunctions,
  convexLogs,
  migrations,
  transcriptionWorker,
} from '@platform/stack-constructs';

import { jankbot, RECORDINGS_BUCKET, VOICE_BOT } from './jankbot';

/** Tracked from the start in each dev server, so there's something to say. */
const PHRASES = ["I don't know", "let's go"];

/**
 * jankbot on fresh stores, with a Discord bot of your own as its one voice bot: core, the primary
 * gateway, the stitcher and the transcription worker, and Convex for the phrases and counts.
 */
export default defineStack('jankbot', (s) => {
  const postgres = s.postgres();
  const redis = s.redis();
  const s3 = s.garage({ buckets: [RECORDINGS_BUCKET] });
  const rubySecret = s.secret();
  const convex = s.convex({
    env: () => ({ ...convexDeploymentEnv(), RUBY_CONVEX_SECRET: rubySecret }),
  });

  const token = s.external('DISCORD_TOKEN', {
    from: 'STACK_JANKBOT_DISCORD_TOKEN',
    for: 'a Discord bot of your own for jankbot (not a deployed one: two connections with one token both answer)',
    required: true,
  });
  const devGuildIds = s.external('DISCORD_DEV_GUILD_IDS', {
    from: 'STACK_JANKBOT_DEV_GUILD_IDS',
    for: "slash commands right away in these servers (comma-separated), and their tracked phrases; without it they're global, which takes up to an hour",
  });

  migrations(s, { postgres });
  convexFunctions(s, convex);
  convexLogs(s, convex);

  // core sends each utterance to it
  transcriptionWorker(s, { redis, s3 });
  const analytics = analyticsService(s, { postgres });

  jankbot(s, {
    postgres,
    redis,
    s3,
    analytics,
    convex,
    rubySecret,
    token,
    devGuildIds,
  });

  s.seed('seed', async ({ log }) => {
    const guildIds = (devGuildIds.value ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean);
    for (const guildId of guildIds) {
      for (const phrase of PHRASES) {
        await convex.call('mutation', 'ruby/phrases:add', {
          secret: rubySecret,
          guildId,
          phrase,
        });
      }
    }
    log(
      guildIds.length > 0
        ? `tracking "${PHRASES.join('", "')}" in ${guildIds.length} servers; /join to call ${VOICE_BOT} in`
        : `/join to call ${VOICE_BOT} in, once its commands are registered`,
    );
  });
});
