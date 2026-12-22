import { defineStack } from '@libs/stack';
import {
  analyticsService,
  backupsWorker,
  convexDeploymentEnv,
  convexFunctions,
  convexLogs,
  embeddingsWorker,
  ffmpegWorker,
  migrations,
} from '@platform/stack-constructs';

import { JANKTM_BUCKETS, janktmService } from './janktm-service';
import { janktmWeb, webOrigin } from './janktm-web';
import { ALICE, BOB, seedJanktm } from './seed';

/**
 * janktm on fresh stores: janktm-service with the workers its flows and search need, janktm-web,
 * and Convex for sign-in. Seeded with two accounts and their albums.
 */
export default defineStack('janktm', (s) => {
  const postgres = s.postgres();
  const redis = s.redis();
  const s3 = s.garage({ buckets: Object.values(JANKTM_BUCKETS) });
  const convex = s.convex({ env: convexDeploymentEnv });

  migrations(s, { postgres });
  convexFunctions(s, convex);
  convexLogs(s, convex);

  ffmpegWorker(s, { redis, s3 });
  backupsWorker(s, {
    redis,
    s3,
    postgres,
    backupBuckets: [JANKTM_BUCKETS.backups],
  });
  // search embeds its queries: text for messages, image for the images they posted
  embeddingsWorker(s, { redis, s3, role: 'text' });
  embeddingsWorker(s, { redis, s3, role: 'image' });

  const analytics = analyticsService(s, { postgres });

  const webPort = s.port(4203);
  const origins = () => [webOrigin(webPort)];
  // browsers upload straight into the incoming bucket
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
    info: () => ({
      [ALICE.email]: ALICE.password,
      [BOB.email]: BOB.password,
    }),
  });

  s.seed('seed', seedJanktm(convex, service));
});
