// Only imports zod, so the spec can run this file on Node's type stripping.
import { z } from 'zod';

/** S3's limit on a key's length, in UTF-8 bytes. */
const MAX_KEY_BYTES = 1024;

const keySchema = z
  .string()
  .min(1)
  .refine((key) => Buffer.byteLength(key) <= MAX_KEY_BYTES, {
    message: `Keys are at most ${MAX_KEY_BYTES} bytes`,
  });

/** An object in the app's own store (Garage). */
export const backupSourceSchema = z.object({
  bucket: z.string().min(1),
  key: keySchema,
});
export type BackupSource = z.infer<typeof backupSourceSchema>;

/** Where the copy goes in the backup store (AWS). The bucket must be one the worker allows. */
export const backupDestinationSchema = z.object({
  bucket: z.string().min(1),
  /** Defaults to the source's key. */
  key: keySchema.optional(),
});
export type BackupDestination = z.infer<typeof backupDestinationSchema>;

/** A CRC64NVME as S3 sends it: 8 bytes, base64. */
const crc64nvmeSchema = z
  .string()
  .regex(/^[A-Za-z0-9+/]{11}=$/, 'A CRC64NVME is 8 bytes of base64');

/**
 * Copies one object from the app's store into the backup store. A backup job never deletes or
 * replaces a copy: if the destination already holds a complete copy of the same size, the job skips it.
 */
export const backupRequestSchema = z.object({
  source: backupSourceSchema,
  destination: backupDestinationSchema,
  /** Fails at once if the source isn't this size, e.g. it was replaced since it was saved. */
  sizeBytes: z.number().int().nonnegative().optional(),
  /**
   * The source's CRC64NVME as the app has it. The copy is still checksummed as it's read, but
   * fails at once (before it's complete) if it isn't this, and a copy already there is only
   * skipped if it has this one.
   */
  expectedChecksumCrc64nvme: crc64nvmeSchema.optional(),
});
export type BackupRequest = z.infer<typeof backupRequestSchema>;

export const backupResultSchema = z.object({
  bucket: z.string(),
  key: z.string(),
  /** Null in a bucket without versioning. */
  versionId: z.string().nullable(),
  /** The whole object's CRC64NVME, base64, as S3 has it (`x-amz-checksum-crc64nvme`). */
  checksumCrc64nvme: z.string(),
  sizeBytes: z.number(),
  storageClass: z.string(),
  /** The copy was already there, so nothing was uploaded. */
  skipped: z.boolean(),
});
export type BackupResult = z.infer<typeof backupResultSchema>;

/**
 * Deletes one copy from the backup store, for good. The bucket must be one the worker allows
 * deletes in, which is a separate, shorter list than the ones it backs up to. Deleting a copy that
 * isn't there is fine, so a delete is safe to retry.
 *
 * It doesn't stop a backup of the same key that's queued or running, whose copy would then stay:
 * queue the delete once that backup is over.
 */
export const backupDeleteRequestSchema = z.object({
  bucket: z.string().min(1),
  key: keySchema,
});
export type BackupDeleteRequest = z.infer<typeof backupDeleteRequestSchema>;

/** What's gone. */
export const backupDeleteResultSchema = z.object({
  bucket: z.string(),
  key: z.string(),
});
export type BackupDeleteResult = z.infer<typeof backupDeleteResultSchema>;
