# backups-worker

Copies objects from the primary S3 store (`S3_*`) into a backup S3 store (`BACKUP_S3_*`), and
deletes copies from the buckets that allow it, one BullMQ job per object. Apps queue jobs as flow
children with [`@platform/backups-client-nest`](../client-nest), so their parent job gets each result.

## What a backup job does

1. Rejects a destination bucket not in `BACKUP_BUCKETS`, or a source that's missing or the wrong
   size, as an `UnrecoverableError` (no retry).
2. HEADs the destination. A copy that's already there (same size, with a CRC64NVME) is skipped, so
   a retry never writes a second version.
3. Streams the source into the backup store without touching disk: one PUT for small objects,
   otherwise a multipart upload of `BACKUP_PART_SIZE_MIB` parts, `BACKUP_PART_CONCURRENCY` at a
   time. The whole object's CRC64NVME is computed in flight and sent, so S3 rejects a corrupted
   upload. A failed multipart upload is aborted.
4. Returns `{ bucket, key, versionId, checksumCrc64nvme, sizeBytes, storageClass, skipped }`.

The copy keeps the source's `Content-Type` and `Content-Disposition`, and records its origin in
`x-amz-meta-source-bucket` and `x-amz-meta-source-key` (URI-encoded).

Jobs get 3 attempts with exponential backoff from a minute. Errors that would only repeat
(permissions, missing bucket, bad request) fail immediately. Jobs that fail for good are kept as dead
letters ([`@libs/nest-dead-letter`](../../../libs/nest/dead-letter)); since they're flow children,
retry them through the app that queued them.

## What a delete job does

Deletes one copy (`{ bucket, key }`) for good, and returns the same. Deleting one that isn't there is
fine, so it's safe to retry.

- Only in `BACKUP_DELETE_BUCKETS`, which is empty by default: no job can delete another bucket's
  backups.
- The bucket has to be unversioned. In a versioned one a delete only hides the object behind a delete
  marker, so the job fails rather than report it gone. The marker stays: remove it to see the object
  again.
- It doesn't wait for or stop a backup of the same key. An app queues it once that backup is over, or
  the copy would stay.

Attempts, permanent errors and dead letters are as for backups.

## Permissions

The backup store's credentials need `s3:PutObject`, `s3:GetObject` (for HEAD) and
`s3:AbortMultipartUpload` on the objects, and `s3:ListBucket` on the bucket. Without `ListBucket`,
a HEAD on a missing key returns 403 instead of 404 and every new backup fails as a permissions
error. `s3:DeleteObject` is only needed on the objects in `BACKUP_DELETE_BUCKETS`; leave it out for
every other bucket.

## Environment

| Variable                                                                     | What                                                                                                                                 |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `REDIS_URL`                                                                  | Must be the same Redis as the apps queueing backups (flows need one).                                                                |
| `UNIVERSE_DB_CONNECTION_STRING`                                              | For dead letters.                                                                                                                    |
| `S3_*`                                                                       | The source store.                                                                                                                    |
| `BACKUP_S3_REGION`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | The backup store.                                                                                                                    |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_FORCE_PATH_STYLE`                           | Unset for AWS; set for other S3-compatible stores.                                                                                   |
| `BACKUP_BUCKETS`                                                             | Comma-separated allowlist of destination buckets.                                                                                    |
| `BACKUP_DELETE_BUCKETS`                                                      | Comma-separated buckets that jobs may delete backups from, each also in `BACKUP_BUCKETS`. Default none.                              |
| `BACKUP_STORAGE_CLASS`                                                       | Default `DEEP_ARCHIVE`.                                                                                                              |
| `BACKUP_CONCURRENCY`                                                         | Jobs at once, default 2.                                                                                                             |
| `BACKUP_PART_SIZE_MIB`, `BACKUP_PART_CONCURRENCY`                            | Default 16 and 4. Part buffers are about `(concurrency + 1) × part size` a job, and sending them over TLS takes about as much again. |

## Development

Run the backups worker with:

```sh
nx serve backups-worker
```
