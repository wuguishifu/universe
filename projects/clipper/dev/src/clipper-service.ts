import {
  type Convex,
  type External,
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

/** Its originals, proxies and cuts, by its default bucket. */
export const CLIPPER_BUCKET = 'clipper';

export interface ClipperServiceDeps {
  /** The `clipper` schema. */
  postgres: Postgres;
  /** Shared with the ffmpeg, embeddings and backups workers, whose jobs it starts. */
  redis: Redis;
  /** Has `CLIPPER_BUCKET`. */
  s3: Garage;
  /** Where backups-worker copies kept cuts. */
  backupBucket: string;
  /** Gets its pipeline's events. */
  analytics: AnalyticsService;
  /** Checks users' tokens and grants. */
  convex: Convex;
  /** The text embeddings worker's model, which cuts are searched with. */
  embeddingModel: string;
  /** For the pipeline's analysis; without it, only cutting by hand works. */
  gemini: External<'GEMINI_API_KEY'>;
}

export function clipperService(
  s: Stack,
  {
    postgres,
    redis,
    s3,
    backupBucket,
    analytics,
    convex,
    embeddingModel,
    gemini,
  }: ClipperServiceDeps,
): Service {
  if (!s3.buckets.includes(CLIPPER_BUCKET)) {
    throw new Error(
      `clipper-service: ${s3.name} has no ${CLIPPER_BUCKET} bucket`,
    );
  }
  const port = s.port(3008);
  const apiToken = s.secret();

  return s.serve('clipper-service', {
    port,
    info: () => ({ API_TOKEN: apiToken }),
    env: (): SchemaEnv<typeof environmentSchema, 'PORT'> => ({
      PORT: port.value,
      API_TOKEN: apiToken,
      ...postgres.env(),
      ...redis.env(),
      ...s3.env(),
      ...analytics.env(),
      ...gemini.env(),
      CONVEX_URL: convex.url,
      CONVEX_SITE_URL: convex.siteUrl,
      CLIPPER_S3_BUCKET: CLIPPER_BUCKET,
      CLIPPER_BACKUP_BUCKET: backupBucket,
      CLIPPER_EMBEDDING_MODEL: embeddingModel,
      // a deployed environment's env file can still have these, though nothing reads them
      ...unset(
        'API_KEY_NAME',
        'PROJECT_NAME',
        'PROJECT_NUMBER',
        'CLIPPER_API_URL',
        'CLIPPER_CONVEX_SECRET',
        'S3_DEFAULT_BUCKET',
      ),
    }),
  });
}
