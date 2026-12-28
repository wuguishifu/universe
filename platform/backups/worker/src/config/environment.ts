import z from 'zod';

import {
  baseEnvironmentSchema,
  commaSeparated,
  createEnvironmentService,
  LocalEnvironmentModule,
} from '@libs/nest-core';
import { type S3Props, s3EnvAdapter } from '@libs/nest-s3';

const MIB = 1024 * 1024;

/** Storage classes a backup can be written in; anything else would be a typo. */
export const BACKUP_STORAGE_CLASSES = [
  'STANDARD',
  'STANDARD_IA',
  'GLACIER_IR',
  'GLACIER',
  'DEEP_ARCHIVE',
] as const;

export const environmentSchema = baseEnvironmentSchema
  .extend({
    /** Must be the Redis of every app that queues backups: flows only work within one. */
    redisUrl: z.string().min(1),
    /** For dead letters (`queue.dead_letter_jobs`). */
    universeDbConnectionString: z.string().min(1),

    // MARK: source store (Garage)
    s3Endpoint: z.string().min(1),
    s3Region: z.string().min(1),
    s3AccessKeyId: z.string().min(1),
    s3SecretAccessKey: z.string().min(1),
    s3ForcePathStyle: z.stringbool(),

    // MARK: backup store (AWS)
    /** Unset for AWS. Set it to back up into another S3 store, e.g. local Garage. */
    backupS3Endpoint: z
      .string()
      .optional()
      .transform((value) => value || undefined),
    backupS3Region: z.string().min(1),
    backupS3AccessKeyId: z.string().min(1),
    backupS3SecretAccessKey: z.string().min(1),
    backupS3ForcePathStyle: z.stringbool().default(false),
    /** The only buckets jobs may write to, e.g. "janktm-album-backups". */
    backupBuckets: commaSeparated.pipe(z.array(z.string()).min(1)),
    /**
     * The only buckets jobs may delete backups from, each one of `backupBuckets` too. Unset, the
     * worker deletes nothing.
     */
    backupDeleteBuckets: commaSeparated.default([]),
    /** What backups are written as. Not every store has every class (Garage ignores it). */
    backupStorageClass: z.enum(BACKUP_STORAGE_CLASSES).default('DEEP_ARCHIVE'),

    // MARK: tuning
    /** Jobs run at once. */
    backupConcurrency: z.coerce.number().int().min(1).default(2),
    /** Multipart upload part size. A job holds about (parts in flight + 1) of these in memory. */
    backupPartSizeMib: z.coerce
      .number()
      .int()
      .min(5)
      .max(5 * 1024)
      .default(16),
    /** Parts each job uploads at once. */
    backupPartConcurrency: z.coerce.number().int().min(1).default(4),
  })
  .refine(
    ({ backupBuckets, backupDeleteBuckets }) =>
      backupDeleteBuckets.every((bucket) => backupBuckets.includes(bucket)),
    {
      path: ['backupDeleteBuckets'],
      message: 'Every bucket has to be one of BACKUP_BUCKETS',
    },
  )
  .transform(
    ({
      backupS3Endpoint,
      backupS3Region,
      backupS3AccessKeyId,
      backupS3SecretAccessKey,
      backupS3ForcePathStyle,
      backupPartSizeMib,
      ...data
    }) => ({
      ...s3EnvAdapter(data),
      backupS3: {
        endpoint: backupS3Endpoint,
        region: backupS3Region,
        accessKeyId: backupS3AccessKeyId,
        secretAccessKey: backupS3SecretAccessKey,
        forcePathStyle: backupS3ForcePathStyle,
        // AWS's checksums are right, so check them, unlike Garage's.
        strictChecksums: true,
      } satisfies S3Props,
      backupPartSizeBytes: backupPartSizeMib * MIB,
    }),
  );

export class EnvironmentService extends createEnvironmentService(
  environmentSchema,
) {}

export const EnvironmentModule =
  LocalEnvironmentModule.forRoot(EnvironmentService);
