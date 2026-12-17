import { z } from 'zod';

import {
  baseEnvironmentSchema,
  createEnvironmentService,
  LocalEnvironmentModule,
} from '@libs/nest-core';
import { s3EnvAdapter } from '@libs/nest-s3';

export type EnvironmentSchema = z.infer<typeof environmentSchema>;
export const environmentSchema = baseEnvironmentSchema
  .extend({
    /** Bearer token for the admin routes (reprocessing, backup retries). */
    apiToken: z.string().min(16),
    /** Must be the ffmpeg and backups workers' Redis: flows only work within one. */
    redisUrl: z.string().min(1),

    analyticsServiceBaseUrl: z.string().min(1),
    analyticsServiceApiToken: z.string().min(1),

    /** Convex Auth's deployment, which signs in the users the library acts for. */
    convexUrl: z.string().min(1),
    /** Convex Auth's JWT issuer. */
    convexSiteUrl: z.url(),
    /**
     * The web app's origins, comma-separated: browsers call the library's routes and its live
     * event stream directly, so only these may (CORS).
     */
    memoriesWebOrigins: z
      .string()
      .min(1)
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim().replace(/\/+$/, ''))
          .filter(Boolean),
      )
      .pipe(z.array(z.url()).min(1)),

    /** The library (the `memories` schema). */
    universeDbConnectionString: z.string().min(1),

    // s3 variables
    s3Endpoint: z.string().min(1),
    s3Region: z.string().min(1),
    s3AccessKeyId: z.string().min(1),
    s3SecretAccessKey: z.string().min(1),
    s3ForcePathStyle: z.stringbool(),
    /**
     * The same store as S3_ENDPOINT, as browsers reach it. URLs handed to the web app are signed
     * for this host, since a presigned URL only works at the host it was signed for.
     */
    s3PublicEndpoint: z.url(),
    /**
     * Where browsers upload to, on URLs the service signs for S3_PUBLIC_ENDPOINT. Uploads are moved
     * out once they're checked; the bucket should expire anything left, and abort stale multipart
     * uploads.
     */
    memoriesIncomingBucket: z.string().min(1).default('memories-incoming'),
    /** The originals, under `.uploads/`. */
    memoriesOriginalsBucket: z.string().min(1).default('memories'),
    /** What's generated from them, under `<itemId>/`. */
    memoriesDerivedBucket: z.string().min(1).default('memories-derived'),
    /**
     * Where backups-worker copies originals, at the same keys. Must be in backups-worker's
     * BACKUP_BUCKETS.
     */
    memoriesBackupBucket: z.string().min(1).default('memories-backups'),

    /** For capture times without an offset (most EXIF), e.g. "America/Los_Angeles". */
    memoriesDefaultTimeZone: z
      .string()
      .default('America/Los_Angeles')
      .refine(isTimeZone, 'Not an IANA time zone'),
  })
  .transform(s3EnvAdapter);

function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

export class EnvironmentService extends createEnvironmentService(
  environmentSchema,
) {}

export const EnvironmentModule =
  LocalEnvironmentModule.forRoot(EnvironmentService);
