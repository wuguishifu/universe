import z from 'zod';

import {
  baseEnvironmentSchema,
  createEnvironmentService,
  LocalEnvironmentModule,
} from '@libs/nest-core';

const MIB = 1024 * 1024;

export const environmentSchema = baseEnvironmentSchema
  .extend({
    /** The same Redis as notifications-service, which alerts are queued for. */
    redisUrl: z.string().min(1),
    /** The database that's backed up. Dead letters go in it too (`queue.dead_letter_jobs`). */
    universeDbConnectionString: z.string().min(1),

    /** The YAML file of tables, schedules and alerts (see backup-config.example.yaml). */
    backupConfigPath: z.string().min(1),

    // MARK: backup store
    backupS3Endpoint: z.url(),
    // Blank (as in .env.example) counts as unset.
    backupS3Region: z
      .string()
      .optional()
      .transform((value) => value || 'auto'),
    backupS3AccessKeyId: z.string().min(1),
    backupS3SecretAccessKey: z.string().min(1),
    backupS3ForcePathStyle: z.stringbool().default(false),
    backupS3Bucket: z.string().min(1),

    // MARK: tuning
    /** pg_dump's major version must be at least the server's. */
    pgDumpPath: z.string().min(1).default('pg_dump'),
    /** A dump still running after this long is killed, and the job retried. */
    pgDumpTimeoutMinutes: z.coerce.number().int().min(1).default(60),
    /** Multipart upload part size. The upload holds about 4 parts in memory. */
    backupPartSizeMib: z.coerce
      .number()
      .int()
      .min(5)
      .max(5 * 1024)
      .default(16),
  })
  .transform(({ backupPartSizeMib, ...data }) => ({
    ...data,
    backupPartSizeBytes: backupPartSizeMib * MIB,
  }));

export type Environment = z.output<typeof environmentSchema>;

export class EnvironmentService extends createEnvironmentService(
  environmentSchema,
) {}

export const EnvironmentModule =
  LocalEnvironmentModule.forRoot(EnvironmentService);
