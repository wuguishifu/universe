// No imports, so the spec can run this file on Node's type stripping.

/** A versioned bucket kept a backup that was to be deleted, behind a delete marker. */
export class NotDeletedError extends Error {
  constructor(bucket: string, key: string) {
    super(
      `${bucket} is versioned, so it still holds ${key} behind a delete marker: backups can only be deleted from an unversioned bucket`,
    );
    this.name = 'NotDeletedError';
  }
}

/** Why backups can't be deleted from `bucket`, or null if they can. */
export function deleteRefusal(
  bucket: string,
  allowedBuckets: ReadonlySet<string>,
): string | null {
  if (allowedBuckets.has(bucket)) return null;
  return `Backups can't be deleted from ${bucket}; BACKUP_DELETE_BUCKETS allows ${[...allowedBuckets].join(', ') || 'none'}`;
}

/**
 * Sends a delete and makes sure the object is gone; it not having been there is fine.
 *
 * @throws NotDeletedError if the bucket only hid it behind a delete marker.
 */
export async function confirmDeleted(
  { bucket, key }: { bucket: string; key: string },
  send: () => Promise<{ DeleteMarker?: boolean }>,
): Promise<void> {
  let hidden: boolean | undefined;
  try {
    ({ DeleteMarker: hidden } = await send());
  } catch (error) {
    // S3 counts a key that isn't there as deleted; other stores may not.
    if (error instanceof Error && error.name === 'NoSuchKey') return;
    throw error;
  }
  if (hidden) throw new NotDeletedError(bucket, key);
}
