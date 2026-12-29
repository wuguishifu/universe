import type {
  Garage,
  Postgres,
  Redis,
  SchemaEnv,
  Service,
  Stack,
} from '@libs/stack';

// Type-only, so the stack checks the env against the app's schema without loading its code.
// eslint-disable-next-line @nx/enforce-module-boundaries
import type { environmentSchema } from '../../../../backups/worker/src/config/environment';

export interface BackupsWorkerDeps {
  /** Must be the Redis of every app that queues backups: flows only work within one. */
  redis: Redis;
  /** Where it copies from. */
  s3: Garage;
  /** For dead letters. */
  postgres: Postgres;
  /** The only buckets it may write backups to. They go in the same Garage as `s3`. */
  backupBuckets: string[];
  /** The ones it may delete backups from. */
  backupDeleteBuckets?: string[];
}

/** backups-worker, backing up into the stack's own Garage rather than AWS. */
export function backupsWorker(
  s: Stack,
  {
    redis,
    s3,
    postgres,
    backupBuckets,
    backupDeleteBuckets = [],
  }: BackupsWorkerDeps,
): Service {
  const missing = backupBuckets.filter(
    (bucket) => !s3.buckets.includes(bucket),
  );
  if (missing.length > 0) {
    throw new Error(
      `backups-worker: ${s3.name} has no ${missing.join(', ')} bucket`,
    );
  }

  return s.serve('backups-worker', {
    env: (): SchemaEnv<typeof environmentSchema> => ({
      ...redis.env(),
      ...s3.env(),
      ...postgres.env(),
      BACKUP_S3_ENDPOINT: s3.endpoint,
      BACKUP_S3_REGION: s3.region,
      BACKUP_S3_FORCE_PATH_STYLE: true,
      BACKUP_S3_ACCESS_KEY_ID: s3.accessKeyId,
      BACKUP_S3_SECRET_ACCESS_KEY: s3.secretAccessKey,
      BACKUP_BUCKETS: backupBuckets.join(','),
      BACKUP_DELETE_BUCKETS: backupDeleteBuckets.join(','),
      // Garage ignores storage classes anyway.
      BACKUP_STORAGE_CLASS: 'STANDARD',
    }),
  });
}
