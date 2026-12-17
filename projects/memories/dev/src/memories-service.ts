import type {
  Convex,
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
import type { environmentSchema } from '../../service/src/config/environment';

export interface MemoriesServiceDeps {
  postgres: Postgres;
  /** Shared with ffmpeg-worker and backups-worker, whose flows it starts. */
  redis: Redis;
  s3: Garage;
  backupBucket: string;
  /** Gets its processing timings. */
  analytics: AnalyticsService;
  /** Checks users' tokens and grants. */
  convex: Convex;
  /** memories-web's, which calls the service from the browser. */
  webOrigins: () => string[];
}

export function memoriesService(
  s: Stack,
  {
    postgres,
    redis,
    s3,
    backupBucket,
    analytics,
    convex,
    webOrigins,
  }: MemoriesServiceDeps,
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
      ...analytics.env(),
      MEMORIES_BACKUP_BUCKET: backupBucket,
      MEMORIES_WEB_ORIGINS: webOrigins().join(','),
      CONVEX_URL: convex.url,
      CONVEX_SITE_URL: convex.siteUrl,
    }),
  });
}
