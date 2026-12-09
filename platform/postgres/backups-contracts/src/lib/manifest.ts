// Only imports zod, so specs and the restore script can run this file on Node's type stripping.
// It's also its own entry point (`@platform/postgres-backups-contracts/manifest`), so the restore
// script doesn't pull in ts-rest or BullMQ.
import { z } from 'zod';

/** The custom-format `pg_dump` archive of a backup. */
export const DUMP_EXTENSION = '.dump';
/** The JSON manifest written next to each dump once the dump is complete. */
export const MANIFEST_EXTENSION = '.json';

export const backupTriggerSchema = z.enum(['schedule', 'manual']);
export type BackupTrigger = z.infer<typeof backupTriggerSchema>;

export const backupTableSchema = z.object({
  /** `schema.table`. */
  name: z.string(),
  /** Postgres's estimate from the last ANALYZE; null if the table has never been analyzed. */
  estimatedRows: z.number().nullable(),
  /** Table, indexes and TOAST, on the server. */
  sizeBytes: z.number(),
});
export type BackupTable = z.infer<typeof backupTableSchema>;

/**
 * What a backup holds. The dump always has the whole schema; only `tables.withData` have their rows
 * in it.
 */
export const backupManifestSchema = z.object({
  version: z.literal(1),
  schedule: z.string(),
  trigger: backupTriggerSchema,
  database: z.string(),
  dumpKey: z.string(),
  sizeBytes: z.number().int().nonnegative(),
  /** Hex SHA-256 of the dump, computed while it was uploaded. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  /** e.g. "18.1". */
  serverVersion: z.string(),
  serverMajor: z.number().int(),
  /** `pg_dump --version`. */
  pgDumpVersion: z.string(),
  /** Extensions the database had, which a server restoring it needs available. */
  extensions: z.array(z.string()),
  tables: z.object({
    withData: z.array(backupTableSchema),
    excluded: z.array(backupTableSchema),
    unclassified: z.array(backupTableSchema),
  }),
  /** Anything that could make a restore fail, e.g. a foreign key into a table without its rows. */
  problems: z.array(z.string()),
});
export type BackupManifest = z.infer<typeof backupManifestSchema>;

/** `2026-12-08T13:00:00.000Z` → `2026-12-08T13-00-00Z`: sortable, and safe in any key or file name. */
export function backupStamp(date: Date): string {
  return date
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replaceAll(':', '-');
}

/** Where a backup started at `date` goes under `prefix`. */
export function backupKeys(
  prefix: string,
  database: string,
  date: Date,
): { dumpKey: string; manifestKey: string } {
  const base = `${prefix}${database}-${backupStamp(date)}`;
  return {
    dumpKey: `${base}${DUMP_EXTENSION}`,
    manifestKey: `${base}${MANIFEST_EXTENSION}`,
  };
}

/** The manifest's key for a dump's key. */
export function manifestKeyFor(dumpKey: string): string {
  if (!dumpKey.endsWith(DUMP_EXTENSION)) {
    throw new Error(`${dumpKey} isn't a dump (${DUMP_EXTENSION})`);
  }
  return `${dumpKey.slice(0, -DUMP_EXTENSION.length)}${MANIFEST_EXTENSION}`;
}
