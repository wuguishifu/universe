// No imports, so scripts and specs can use it without loading the stores.

/** Which file it is: two with the same checksum and size are the same one. */
export type FileIdentity = { checksumCrc64nvme: string; sizeBytes: number };

/**
 * What to take an advisory lock on (`pg_advisory_xact_lock(hashtextextended(<this>, 0))`) before
 * deciding whose item a file is, so two transactions can't decide at once. Take it before locking
 * any rows.
 */
export function fileLockKey(
  schemaName: string,
  { checksumCrc64nvme, sizeBytes }: FileIdentity,
): string {
  return JSON.stringify([schemaName, checksumCrc64nvme, sizeBytes]);
}
