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

import { CLIPPER_BUCKET, clipperService } from './clipper-service';
import { clipperWeb } from './clipper-web';
import { ALICE, BOB, seedClipper } from './seed';

const BACKUP_BUCKET = 'clipper-backups';

/**
 * clipper on fresh stores: clipper-service with the workers it needs, clipper-web, and Convex for
 * sign-in. Seeded with two accounts and their recordings, mostly cut by hand. The pipeline's AI analysis needs a Gemini key of your own.
 */
export default defineStack('clipper', (s) => {
  const postgres = s.postgres();
  const redis = s.redis();
  const s3 = s.garage({ buckets: [CLIPPER_BUCKET, BACKUP_BUCKET] });
  const convex = s.convex({ env: convexDeploymentEnv });

  const gemini = s.external('GEMINI_API_KEY', {
    for: "clipper's AI clips (the pipeline's analysis, and detect in the editor)",
    // it won't start without one
    placeholder: 'not-set',
  });
  const github = s.external('GITHUB_TOKEN', {
    for: "clipper-web's downloads page, past GitHub's rate limit for anonymous calls",
  });

  migrations(s, { postgres });
  convexFunctions(s, convex);
  convexLogs(s, convex);

  // cuts, proxies and thumbnails
  ffmpegWorker(s, { redis, s3 });
  // kept cuts, and deletes of theirs
  backupsWorker(s, {
    redis,
    s3,
    postgres,
    backupBuckets: [BACKUP_BUCKET],
    backupDeleteBuckets: [BACKUP_BUCKET],
  });
  // cuts' descriptions, and searches
  const embeddings = embeddingsWorker(s, { redis, s3, role: 'text' });

  const analytics = analyticsService(s, { postgres });

  const service = clipperService(s, {
    postgres,
    redis,
    s3,
    backupBucket: BACKUP_BUCKET,
    analytics,
    convex,
    embeddingModel: embeddings.model,
    gemini,
  });
  clipperWeb(s, {
    service,
    convex,
    github,
    info: () => ({
      [ALICE.email]: ALICE.password,
      [BOB.email]: BOB.password,
    }),
  });

  s.seed('seed', seedClipper(convex, service, gemini));
});
