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
import type { environmentSchema } from '../../service/src/config/environment';

export interface MemoriesServiceDeps {
  postgres: Postgres;
  /** Shared with ffmpeg-worker and backups-worker, whose flows it starts. */
  redis: Redis;
  s3: Garage;
  backupBucket: string;
}

/** Where `nx serve memories-web` runs, which calls the service from the browser. */
const MEMORIES_WEB_ORIGIN = 'http://localhost:4207';

/**
 * This stack has no Convex, so routes that need a signed-in user fail; the admin routes (with
 * API_TOKEN) work. `.invalid` never resolves.
 */
const NO_CONVEX = 'http://convex.invalid';

export function memoriesService(
  s: Stack,
  { postgres, redis, s3, backupBucket }: MemoriesServiceDeps,
): Service {
  const port = s.port(3017);
  const apiToken = s.secret();

  return s.serve('memories-service', {
    port,
    info: () => ({ API_TOKEN: apiToken }),
    env: (): SchemaEnv<typeof environmentSchema, 'PORT'> => ({
      PORT: port.value,
      API_TOKEN: apiToken,
      ...postgres.env(),
      ...redis.env(),
      ...s3.env(),
      MEMORIES_BACKUP_BUCKET: backupBucket,
      MEMORIES_WEB_ORIGINS: MEMORIES_WEB_ORIGIN,
      CONVEX_URL: NO_CONVEX,
      CONVEX_SITE_URL: NO_CONVEX,
    }),
  });
}
