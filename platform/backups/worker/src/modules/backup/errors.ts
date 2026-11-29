// No imports, so the spec can run this file on Node's type stripping.

/**
 * S3 errors no retry can fix: a missing bucket, missing permissions, or a storage class the store
 * doesn't have. By name (S3's error code) rather than class, so either store's SDK errors count.
 */
const PERMANENT_S3_ERRORS = new Set([
  'AccessDenied',
  'AllAccessDisabled',
  'InvalidAccessKeyId',
  'SignatureDoesNotMatch',
  'NoSuchBucket',
  'InvalidBucketName',
  'InvalidStorageClass',
  'KeyTooLongError',
]);

/** Whether `error` is an S3 error that would only happen again. */
export function isPermanentS3Error(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (PERMANENT_S3_ERRORS.has(error.name)) return true;
  // A HEAD's 403 has no body to name it with.
  return httpStatusOf(error) === 403;
}

function httpStatusOf(error: Error): number | undefined {
  if (!('$metadata' in error)) return undefined;
  const metadata = error.$metadata;
  if (typeof metadata !== 'object' || metadata === null) return undefined;
  if (!('httpStatusCode' in metadata)) return undefined;
  return typeof metadata.httpStatusCode === 'number'
    ? metadata.httpStatusCode
    : undefined;
}
