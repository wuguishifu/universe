import { defineStack } from '@libs/stack';
import {
  backupsWorker,
  ffmpegWorker,
  migrations,
} from '@platform/stack-constructs';

import { memoriesService } from './memories-service';

const BACKUP_BUCKET = 'memories-backups';

/** memories-service with the workers its flows need, on fresh stores. */
export default defineStack('memories', (s) => {
  const postgres = s.postgres();
  const redis = s.redis();
  const s3 = s.garage({
    buckets: [
      'memories',
      'memories-derived',
      'memories-incoming',
      BACKUP_BUCKET,
    ],
  });

  migrations(s, { postgres });

  ffmpegWorker(s, { redis, s3 });
  backupsWorker(s, { redis, s3, postgres, backupBuckets: [BACKUP_BUCKET] });
  memoriesService(s, { postgres, redis, s3, backupBucket: BACKUP_BUCKET });
});
