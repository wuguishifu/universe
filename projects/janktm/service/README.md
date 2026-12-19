# janktm-service

The janktm photo album's backend, plus message search for janktm-web. It owns the album's data
(the `janktm_album` Postgres schema, [`@projects/janktm-db-schema`](../db-schema/src/schema.ts)),
signs every URL browsers use to upload and view media, and processes uploads into the album. The
album itself is [`@libs/photos-library-core`](../../../libs/photos-library/core/README.md); this
service gives it its tables and buckets, and serves its routes.

## How it works

- **Routes** ([`@projects/janktm-contracts`](../contracts/src/lib/root.ts)): the album, uploads and
  search are called by browsers on behalf of a signed-in user with a `janktm` grant (Convex Auth,
  checked by `ConvexJwtGuard`). `items/reprocess` and `backups/retry` are admin routes behind
  `API_TOKEN`.
- **Live events**: `GET /api/events` streams `JANKTM_LIVE_TOPICS` (an album changed, your uploads
  moved on) as Server-Sent Events, so the web app refetches what changed. Events don't leave the
  process, so the service runs as one instance.
- **Uploads**: the browser sends files straight to the incoming bucket on presigned URLs. On
  `complete`, a `promote` job checks the file, copies it into the originals bucket and makes it an
  item. If its album already has the file (same CRC64NVME and size), the upload is a duplicate and
  both copies go. If only its uploader has it, in another album, that item is added to this one.
- **Processing**: each item gets an ffmpeg-worker job (thumbnail, lightbox image, hover loop, web
  copy), whose result a `complete` job saves, and a backups-worker job that copies its original to
  the backup bucket. Both are BullMQ flows on the shared Redis.
- **Upkeep**, every five minutes: re-queues uploads whose promotion never ran, expires abandoned
  uploads, and deletes replaced derivatives whose delete failed.

## Environment

From `environment-config.json`'s `secretsPaths` (`nx setup environment`):

| Variable                                    |                                                                                          |
| ------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `UNIVERSE_DB_CONNECTION_STRING`             | Postgres (the album, and the `insights` messages search reads)                           |
| `REDIS_URL`                                 | The Redis every service shares: flows only work within one                               |
| `ANALYTICS_SERVICE_*`                       | analytics-service, which processing timings are sent to                                  |
| `S3_*`                                      | The S3 store; `S3_PUBLIC_ENDPOINT` is the host browsers reach, which URLs are signed for |
| `CONVEX_URL`, `CONVEX_SITE_URL`             | Convex Auth, for signed-in users and their grants                                        |
| `JANKTM_WEB_ORIGINS`                        | The web app's origins, comma-separated, for CORS                                         |
| `API_TOKEN`                                 | For the admin routes                                                                     |
| `ALBUM_*_BUCKET`, `ALBUM_DEFAULT_TIME_ZONE` | Optional; see [`environment.ts`](src/config/environment.ts)                              |

## Commands

```sh
nx serve janktm-service
nx test janktm-service
nx build janktm-service
nx import-convex janktm-service --args="<export dir>"   # one-time move from a Convex export
nx delete-import-duplicates janktm-service --args="<import output>"   # then delete what it left out
nx merge-copies janktm-service   # merge each uploader's copies of a file into one item (dry run; --args="--yes")
```
