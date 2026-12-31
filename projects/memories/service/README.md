# memories-service

The memories photo library's backend: a family photo library with shared albums. It owns the
library's data (the `memories` Postgres schema, [`@projects/memories-db-schema`](../db-schema/src/schema.ts)),
and runs [`@libs/photos-library-core`](../../../libs/photos-library/core/README.md) on it: uploads,
processing and backups work as they do in janktm-service.

## How it works

- **Routes** ([`@projects/memories-contracts`](../contracts/src/lib/root.ts)): the library's albums,
  items and uploads are called by browsers and the iPhone app on behalf of a signed-in user with a
  `memories` grant (Convex Auth, checked by `ConvexJwtGuard`). `items/reprocess` and
  `backups/retry` are admin routes behind `API_TOKEN`.
- **Shared albums:** someone sees the albums they own or were added to (`album_members`,
  [`album-access.ts`](src/modules/albums/album-access.ts)). Making an album makes you its owner;
  only the owner adds and removes members, and a member can leave. The owner can take
  any item out of the album, and a member only those they uploaded. Only the owner can delete the
  album, which leaves its items in their uploaders' libraries.
- **Collections** (`/api/collections`, [`collections`](src/modules/collections)) are an album's named
  parts, one level deep. Whoever can see the album can see, make, rename, fill and delete them.
  An item is in at most one collection of an album, and leaves it when it leaves the album; deleting a
  collection leaves its items in the album. `GET /api/albums/:id/entries` is the album, newest first,
  with each collection as one entry, placed by its latest item. The photos library doesn't know about them:
  they're memories' own tables, on its `album_items`. `entries` and a collection's items are read a
  month at a time as the library's lists are (`months`, `month`, `ids`). Files can be uploaded straight into one
  (`collections.startUpload`): `collection_uploads` remembers where each goes, and the service puts it
  there as it becomes the album's item.
- **Items** belong to whoever uploaded them, and can be in several albums. Only they can delete one,
  which takes it out of every album, or add or move it to another.
- **Library** (`/api/library`): everything the signed-in user uploaded, newest first, or only what's in
  no album (`unfiled=true`) or their favorites (`favorites=true`). Uploads can go straight there,
  without an album.
- **Favorites** (`/api/library/favorites`): the items someone marked in their own library, which only
  they see. `favoriteIds` is all of them at once, for an app to mark them wherever they show up, such as
  in an album. The photos library doesn't know about them: they're memories' own table.
- **Live events**: `GET /api/events` streams the library's topics as Server-Sent Events. A stream
  can only follow the albums its user can see, and their own uploads. Events don't leave the
  process, so the service runs as one instance.
- **Queues** have the library's names under this service's own BullMQ prefix
  (`memories-service-queue`), on the Redis the ffmpeg and backups workers use.

## Environment

From `environment-config.json`'s `secretsPaths` (`nx setup environment`):

| Variable                                          |                                                                                          |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `UNIVERSE_DB_CONNECTION_STRING`                   | Postgres (the `memories` schema)                                                         |
| `REDIS_URL`                                       | The Redis every service shares: flows only work within one                               |
| `ANALYTICS_SERVICE_*`                             | analytics-service, which processing timings are sent to                                  |
| `S3_*`                                            | The S3 store; `S3_PUBLIC_ENDPOINT` is the host browsers reach, which URLs are signed for |
| `CONVEX_URL`, `CONVEX_SITE_URL`                   | Convex Auth, for signed-in users and their grants                                        |
| `MEMORIES_WEB_ORIGINS`                            | The web app's origins, comma-separated, for CORS                                         |
| `API_TOKEN`                                       | For the admin routes                                                                     |
| `MEMORIES_*_BUCKET`, `MEMORIES_DEFAULT_TIME_ZONE` | Optional; see [`environment.ts`](src/config/environment.ts)                              |

## Commands

```sh
nx serve memories-service
nx build memories-service
nx reconcile-live-photos memories-service   # merge Live Photos uploaded as two items (dry run; --args="--yes --service-url <url>")
```
