import {
  type Convex,
  type Garage,
  type Postgres,
  type Redis,
  type SchemaEnv,
  type Service,
  type Stack,
  unset,
} from '@libs/stack';
import type { AnalyticsService } from '@platform/stack-constructs';

// Type-only, so the stack checks the env against the app's schema without loading its code.
// eslint-disable-next-line @nx/enforce-module-boundaries
import type { environmentSchema } from '../../service/src/config/environment';

/** The album's buckets, by their defaults in janktm-service's environment. */
export const JANKTM_BUCKETS = {
  incoming: 'janktm-album-incoming',
  originals: 'janktm-album',
  derived: 'janktm-album-derived',
  backups: 'janktm-album-backups',
  /** insights-discord-bot's image copies, which image search signs URLs for. */
  insightsImages: 'insights-images',
} as const;

export interface JanktmServiceDeps {
  /** The album, and the `insights` messages search reads. */
  postgres: Postgres;
  /** Shared with the ffmpeg, backups and embeddings workers. */
  redis: Redis;
  /** Has every bucket in `JANKTM_BUCKETS`. */
  s3: Garage;
  /** Gets its processing timings. */
  analytics: AnalyticsService;
  /** Checks users' tokens and grants. */
  convex: Convex;
  /** janktm-web's, which calls the service from the browser. */
  webOrigins: () => string[];
}

export function janktmService(
  s: Stack,
  { postgres, redis, s3, analytics, convex, webOrigins }: JanktmServiceDeps,
): Service {
  const missing = Object.values(JANKTM_BUCKETS).filter(
    (bucket) => !s3.buckets.includes(bucket),
  );
  if (missing.length > 0) {
    throw new Error(
      `janktm-service: ${s3.name} has no ${missing.join(', ')} bucket`,
    );
  }

  const port = s.port(3013);
  const apiToken = s.secret();

  return s.serve('janktm-service', {
    port,
    info: () => ({ API_TOKEN: apiToken }),
    env: (): SchemaEnv<typeof environmentSchema, 'PORT'> => ({
      PORT: port.value,
      API_TOKEN: apiToken,
      ...postgres.env(),
      ...redis.env(),
      ...s3.env(),
      ...analytics.env(),
      JANKTM_WEB_ORIGINS: webOrigins().join(','),
      CONVEX_URL: convex.url,
      CONVEX_SITE_URL: convex.siteUrl,
      ALBUM_INCOMING_BUCKET: JANKTM_BUCKETS.incoming,
      ALBUM_ORIGINALS_BUCKET: JANKTM_BUCKETS.originals,
      ALBUM_DERIVED_BUCKET: JANKTM_BUCKETS.derived,
      ALBUM_BACKUP_BUCKET: JANKTM_BUCKETS.backups,
      INSIGHTS_IMAGES_BUCKET: JANKTM_BUCKETS.insightsImages,
      // a deployed environment's env file can still have it, though nothing reads it
      ...unset('JANKTM_CONVEX_SECRET'),
    }),
  });
}
