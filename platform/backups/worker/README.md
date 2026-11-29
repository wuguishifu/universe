# backups-worker

Copies objects from Garage into an off-site backup store (AWS S3, written straight into Deep
Archive), one BullMQ job per object. Apps queue jobs as flow children with
[`@platform/backups-client-nest`](../client-nest), so their own parent job hears how each one went.
The first is janktm's album: every upload's original is backed up once it's an item.

## What a job does

1. Refuses a destination bucket that isn't in `BACKUP_BUCKETS`, and a source that's missing or isn't
   the size the job says. These are `UnrecoverableError`s, so they fail without retrying.
2. HEADs the destination. A copy that's already there (same size, with a CRC64NVME) is skipped, so a
   retry never adds a second Deep Archive version to pay for.
3. Streams the source from Garage into the backup store without touching disk: one PUT for small
   objects, or a multipart upload of `BACKUP_PART_SIZE_MIB` parts, `BACKUP_PART_CONCURRENCY` at a
   time. It computes the whole object's CRC64NVME as the bytes go by and sends it, so S3 refuses the
   object unless every byte arrived as read. A failed multipart upload is aborted.
4. Returns `{ bucket, key, versionId, checksumCrc64nvme, sizeBytes, storageClass, skipped }`.

The copy keeps the source's `Content-Type` and `Content-Disposition`, and records where it came from
in `x-amz-meta-source-bucket` and `x-amz-meta-source-key` (URI-encoded).

Jobs get 3 attempts with exponential backoff from a minute. Failures that would only happen again
(missing permissions, a missing bucket, a bad request) fail at once.

## Dead letters

A job that fails for good is kept in Postgres (`queue.dead_letter_jobs`, through
[`@libs/nest-dead-letter`](../../../libs/nest/dead-letter)), and a notification goes out on the
`general` channel. Look at them with [`tools/scripts/dead-letters`](../../../tools/scripts/dead-letters).
Backups are flow children, so retry them through the app that queued them. For janktm that's
`POST /api/backups/retry` on janktm-service.

## Environment

| Variable                                                                     | What                                                                           |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `REDIS_URL`                                                                  | The Redis every app that queues backups uses: flows only work within one.      |
| `UNIVERSE_DB_CONNECTION_STRING`                                              | For dead letters.                                                              |
| `S3_*`                                                                       | Garage, where backups come from (`platform/s3`).                               |
| `BACKUP_S3_REGION`, `BACKUP_S3_ACCESS_KEY_ID`, `BACKUP_S3_SECRET_ACCESS_KEY` | The backup store. For AWS, the bucket's region and the IAM user's keys.        |
| `BACKUP_S3_ENDPOINT`, `BACKUP_S3_FORCE_PATH_STYLE`                           | Unset for AWS. Locally they point at Garage.                                   |
| `BACKUP_BUCKETS`                                                             | Comma-separated: the only buckets jobs may write to.                           |
| `BACKUP_STORAGE_CLASS`                                                       | Default `DEEP_ARCHIVE`. Locally `STANDARD` (Garage ignores it anyway).         |
| `BACKUP_CONCURRENCY`                                                         | Jobs at once, default 2.                                                       |
| `BACKUP_PART_SIZE_MIB`, `BACKUP_PART_CONCURRENCY`                            | Default 16 and 4. A job holds about `(concurrency + 1) × part size` in memory. |

In Infisical, the backup store's variables are under `platform/backups/worker`.

## AWS setup

The IAM user needs these on the backup bucket and nothing else. It can't delete anything:
backups are append-only.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["s3:PutObject", "s3:GetObject", "s3:AbortMultipartUpload"],
      "Resource": "arn:aws:s3:::janktm-album-backups/*"
    },
    {
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": "arn:aws:s3:::janktm-album-backups"
    }
  ]
}
```

- `s3:GetObject` is what a HEAD needs. It can't read Deep Archive objects' bytes without a restore.
- `s3:ListBucket` makes S3 answer a HEAD for a missing key with 404 rather than 403. Without it,
  every new backup looks like a permissions error and fails for good.
- Turn on versioning, so nothing can be overwritten for real.
- Add a lifecycle rule that aborts incomplete multipart uploads after a few days, in case the worker
  dies mid-upload before it can abort one itself.

## Running it locally

`nx up environment` creates the `janktm-album-backups` bucket in local Garage, and
`tools/environment/local/secrets.yaml` points the backup store at it. Then:

```sh
nx serve backups-worker
```
