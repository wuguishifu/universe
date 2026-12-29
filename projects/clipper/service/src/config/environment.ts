import { z } from 'zod';

import {
  baseEnvironmentSchema,
  createEnvironmentService,
  LocalEnvironmentModule,
} from '@libs/nest-core';
import { s3EnvAdapter } from '@libs/nest-s3';

/**
 * The S3 store registered at S3_PUBLIC_ENDPOINT, for presigned URLs that clients outside the
 * cluster open: the desktop app's upload parts, and cuts' media.
 */
export const PUBLIC_S3_STORE = 'public';

export type EnvironmentSchema = z.infer<typeof environmentSchema>;
export const environmentSchema = baseEnvironmentSchema
  .extend({
    /** Bearer token for every endpoint but health and version; the pipeline's also take a user's. */
    apiToken: z.string().min(16),
    /** Must be the ffmpeg, embeddings and backups workers' Redis: flows only work within one. */
    redisUrl: z.string().min(1),

    analyticsServiceBaseUrl: z.string().min(1),
    analyticsServiceApiToken: z.string().min(1),

    /** Where clipper's tables are (the `clipper` schema). */
    universeDbConnectionString: z.string().min(1),

    /** Convex Auth: checks users' grants, and has what they're shown as. */
    convexUrl: z.string().min(1),
    /** Convex Auth's JWT issuer, for signed-in users. */
    convexSiteUrl: z.url(),

    geminiApiKey: z.string().min(1),
    /** Once today's (UTC) Gemini spend reaches this, clip jobs wait until tomorrow. */
    clipperDailySpendLimitUsd: z.coerce.number().positive().default(25),

    // s3 variables
    s3Endpoint: z.string().min(1),
    s3Region: z.string().min(1),
    s3AccessKeyId: z.string().min(1),
    s3SecretAccessKey: z.string().min(1),
    s3ForcePathStyle: z.stringbool(),
    /**
     * The same store as S3_ENDPOINT, as clients outside reach it. Upload and media URLs are signed
     * for this host, since a presigned URL only works at the host it was signed for.
     */
    s3PublicEndpoint: z.url(),
    /** Clips' originals, proxies and cuts (raw/, proxies/ and cuts/, by clip ID). */
    clipperS3Bucket: z.string().min(1).default('clipper'),
    /**
     * Where backups-worker copies kept cuts, at the same keys. Must be in backups-worker's
     * BACKUP_BUCKETS, and in its BACKUP_DELETE_BUCKETS, as a deleted cut's backup is deleted too.
     */
    clipperBackupBucket: z.string().min(1).default('clipper-backups'),

    ffmpegPath: z.string().default('ffmpeg'),
    /** Where ffprobe is, if it isn't next to ffmpeg. Recorders' proxies are refused without it. */
    ffprobePath: z.string().min(1).optional(),

    /** The embeddings worker's model, as it reports it. Cuts are searched with its vectors. */
    clipperEmbeddingModel: z.string().min(1),
  })
  .transform(s3EnvAdapter);

export class EnvironmentService extends createEnvironmentService(
  environmentSchema,
) {}

export const EnvironmentModule =
  LocalEnvironmentModule.forRoot(EnvironmentService);
