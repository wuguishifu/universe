# `@libs/photos-library-core`

A photos library's backend, as a Nest module: albums and items, uploads from the browser,
processing on ffmpeg-worker, and backups on backups-worker. Each app that uses it has its own
tables, buckets and queues, and keeps its own controllers.

## How It Works

- **`PhotosLibraryModule.forRootAsync`** takes the app's `schema` (any schema
  [`createPhotosLibrarySchema`](../db-schema/README.md) made) and `config` (its buckets, the
  public S3 endpoint and credentials uploads are signed with, and a default time zone for capture
  times). It provides the stores and services, and runs the processors and the upkeep.
- **The app registers what it needs:** `UniverseDbModule`, `S3Module` twice (the default store, and
  `PHOTOS_LIBRARY_PUBLIC_S3_STORE` at the public endpoint, which URLs for browsers are signed for),
  `BullRootModule`, `FfmpegClientModule`, `BackupsClientModule`, `LiveEventsModule`,
  `TrackingModule` and `ScheduleModule`.
- **Queues:** every library has the same queue names (`PHOTOS_LIBRARY_QUEUE_CONFIG`), so each app
  sets its own `BullRootModule` prefix to keep its jobs apart.
- **Routes** are the app's: its controllers call `AlbumsService`, `UploadsService` and the queues,
  against its own contracts, which mount
  [`@libs/photos-library-contracts`](../contracts/README.md)' routes.
- **Access:** `forRootAsync`'s optional `access` (`AlbumAccess`) says which albums each signed-in
  user can see, as a condition on `albums`, and can give an album's maker access in the transaction
  that makes it. Its `ownedBy` says who owns an album: they can delete or move any of its items, and
  anyone else only what they uploaded. Every user-facing method takes the viewer's ID; admin routes and
  jobs see everything. The default, `EVERY_ALBUM`, lets everyone see every album. Live events are
  the app's: check `AlbumsService.canSee` before subscribing someone to an album's topic.
- **Uploads:** the client sends each file straight to the incoming bucket on presigned URLs, and
  promoting it moves it into the originals bucket, reads its metadata (with
  [`@libs/photos-library-media`](../media/README.md)) and makes it an item. A Live Photo's still
  brings its MOV (`motion`) in the same upload; promoting fails it unless Apple gave both the same
  content identifier, and the item gets a hover loop of the video and a full-size copy with its
  sound (`preview`) to play in the viewer.
- **Analytics:** each item processed (or reprocessed) sends `album_item-processed`, with its
  original's size and how long the ffmpeg job waited, downloaded, ran each step and uploaded.
- **Deleting items** (`AlbumsService.deleteItems`) removes their rows at once, and puts their files
  in `pending_deletes` in the same transaction. `DeleteObjectProcessor` then deletes those from S3,
  a few a second so a big batch doesn't slow the store down, and upkeep queues any it missed. The
  copies in the backup store stay, and so do their `item_backups` rows. An original whose backup is
  still queued is kept until that's over. Backups only copy originals, so a Live Photo's video has
  no copy once it's deleted.
- **Moving items** (`AlbumsService.moveItems`) to another album the viewer sees only changes whose
  items they are: files, uploaders and backups stay as they are. An album holds each file once, so one
  the other album already has stays where it is and is returned as a duplicate. An album whose chosen
  cover moves goes back to its first item's.
- **Extra columns:** the stores read and return only the library's own columns
  (`LibraryTables.columns`), so a project's extra ones (an embedding, say) are never loaded by
  accident. The app reads those with its own queries.
- **Kinds:** item and derivative kinds are written out in both the contracts and the db-schema lib;
  [`store/db.ts`](src/lib/store/db.ts) fails to compile if they drift.

## Commands

- Typecheck: `pnpm nx typecheck photos-library-core`
- Lint: `pnpm nx lint photos-library-core`
- Test: `pnpm nx test photos-library-core`
