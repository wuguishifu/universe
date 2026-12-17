import { defineStack } from '@libs/stack';
import {
  analyticsService,
  backupsWorker,
  convexDeploymentEnv,
  convexFunctions,
  convexLogs,
  ffmpegWorker,
  migrations,
} from '@platform/stack-constructs';

import { memoriesMobile } from './memories-mobile';
import { memoriesService } from './memories-service';
import { memoriesWeb, webOrigin } from './memories-web';
import { ALICE, BOB, seedMemories } from './seed';

const BACKUP_BUCKET = 'memories-backups';
const INCOMING_BUCKET = 'memories-incoming';

/**
 * memories on fresh stores: memories-service with the workers its flows need, memories-web,
 * Metro for memories-mobile, and Convex for sign-in. Seeded with two accounts and their albums.
 */
export default defineStack('memories', (s) => {
  const postgres = s.postgres();
  const redis = s.redis();
  const s3 = s.garage({
    buckets: ['memories', 'memories-derived', INCOMING_BUCKET, BACKUP_BUCKET],
  });
  const convex = s.convex({ env: convexDeploymentEnv });

  migrations(s, { postgres });
  convexFunctions(s, convex);
  convexLogs(s, convex);

  ffmpegWorker(s, { redis, s3 });
  backupsWorker(s, { redis, s3, postgres, backupBuckets: [BACKUP_BUCKET] });

  const analytics = analyticsService(s, { postgres });

  const webPort = s.port(4207);
  const origins = () => [webOrigin(webPort)];
  // browsers upload straight into the incoming bucket
  s3.cors(INCOMING_BUCKET, origins);

  const service = memoriesService(s, {
    postgres,
    redis,
    s3,
    backupBucket: BACKUP_BUCKET,
    analytics,
    convex,
    webOrigins: origins,
  });
  memoriesWeb(s, {
    port: webPort,
    service,
    convex,
    info: () => ({
      [ALICE.email]: ALICE.password,
      [BOB.email]: BOB.password,
    }),
  });
  memoriesMobile(s, { service, convex });

  s.seed('seed', seedMemories(convex, service));
});
