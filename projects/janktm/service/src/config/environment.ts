import { z } from 'zod';

import {
  baseEnvironmentSchema,
  createEnvironmentService,
  LocalEnvironmentModule,
} from '@libs/nest-core';
import { s3EnvAdapter } from '@libs/nest-s3';
import { PHOTOS_LIBRARY_PUBLIC_S3_STORE } from '@libs/photos-library-core';

/** The S3 store registered at S3_PUBLIC_ENDPOINT, for presigned URLs that browsers open. */
export const PUBLIC_S3_STORE = PHOTOS_LIBRARY_PUBLIC_S3_STORE;

export type EnvironmentSchema = z.infer<typeof environmentSchema>;
export const environmentSchema = baseEnvironmentSchema
  .extend({
    /** Bearer token for every endpoint but health and version. */
    apiToken: z.string().min(16),
    /**
     * Must be the ffmpeg, backups and embeddings workers' Redis: flows only work within one, and
     * search embeds its queries on the embeddings worker. Search results are cached in it too.
     */
    redisUrl: z.string().min(1),

    analyticsServiceBaseUrl: z.string().min(1),
    analyticsServiceApiToken: z.string().min(1),

    /** Convex Auth's deployment, which signs in the users the album and search act for. */
    convexUrl: z.string().min(1),
    /** Convex Auth's JWT issuer. */
    convexSiteUrl: z.url(),
    /**
     * The web app's origins, comma-separated: browsers call the album's routes and its live event
     * stream directly, so only these may (CORS).
     */
    janktmWebOrigins: z
      .string()
      .min(1)
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim().replace(/\/+$/, ''))
          .filter(Boolean),
      )
      .pipe(z.array(z.url()).min(1)),

    /**
     * The album (the `janktm_album` schema), and the messages search reads, which
     * insights-discord-bot indexes (the `insights` schema).
     */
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
    albumIncomingBucket: z.string().min(1).default('janktm-album-incoming'),
    /**
     * The album's originals: uploads from the app under `.uploads/`, and the files of albums
     * imported before uploads (one top-level folder each).
     */
    albumOriginalsBucket: z.string().min(1).default('janktm-album'),
    /** What's generated from them, under `<itemId>/`. */
    albumDerivedBucket: z.string().min(1).default('janktm-album-derived'),
    /**
     * Where backups-worker copies uploaded originals (in AWS, Deep Archive), at the same keys. Must
     * be in backups-worker's BACKUP_BUCKETS.
     */
    albumBackupBucket: z.string().min(1).default('janktm-album-backups'),

    /**
     * Where insights-discord-bot copies the images it indexes (its IMAGES_BUCKET). Image search
     * hands out presigned URLs for them, so the S3 key must be able to read it.
     */
    insightsImagesBucket: z.string().min(1).default('insights-images'),

    /** For capture times without an offset (most EXIF), e.g. "America/Los_Angeles". */
    albumDefaultTimeZone: z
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
