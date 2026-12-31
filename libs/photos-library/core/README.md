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
  that makes it. Its `ownedBy` says who owns an album: they can delete it, or take out any of its items, and
  anyone else only what they uploaded. Every user-facing method takes the viewer's ID; admin routes and
  jobs see everything. The default, `EVERY_ALBUM`, lets everyone see every album. Live events are
  the app's: check `AlbumsService.canSee` before subscribing someone to an album's topic.
- **Items and albums:** an item belongs to whoever uploaded it, and can be in any number of albums
  (`album_items`). Its files, processing and backup are its own, whichever albums it's in.
- **Someone's library** (`LibraryService`) is everything they uploaded, newest first, whether it's in
  albums or not (`unfiled` for only what's in none, and `only` for an app's own condition, such as
  favorites). Only they see it. With
  `uploadsWithoutAlbum` in its config, an app also takes uploads that go into no album; by default each needs one.
- **Long lists:** an album or a library can be too long to load, so a grid asks how many items each
  month has (`months`, in the viewer's time zone) and then only for the months on screen (`month` on a
  page). A range to select is asked for by its two ends or its month (`itemIds`), and read once, so
  what's uploaded into it afterwards isn't selected.
- **Duplicates:** a file is told by its CRC64NVME and size. Uploading one the album already has does
  nothing, and uploading one the uploader already has adds their item to the album (or does nothing,
  without an album); neither is sent if it's small enough for a single PUT, whose checksum is known up front. Someone else's copy is an
  item of its own.
- **Uploads:** the client sends each file straight to the incoming bucket on presigned URLs, and
  promoting it moves it into the originals bucket, reads its metadata (with
  [`@libs/photos-library-media`](../media/README.md)) and makes it an item. A Live Photo's still
  brings its MOV (`motion`) in the same upload; promoting fails it unless Apple gave both the same
  content identifier, and the item gets a hover loop of the video and a full-size copy with its
  sound (`preview`) to play in the viewer.
- **Uploads into a part of an album** the library doesn't know about: the app notes where each goes in
  `UploadsService.start`'s `saved`, and puts it there in `uploadPlaced`, in the transaction that makes it
  the album's item or finds the album has it.
- **Capture times** come from the best clue a file has (`captureTime`): the date in the XMP sidecar
  picked with it, then its own metadata, a date in its name or its album's, and last when it was
  modified.
- **Downloads** go straight to S3 on presigned URLs, except originals that may not say when they were
  taken (`mayLackDate`: the item's date came from a sidecar or the file's name). `OriginalsService`
  reads those, up to 64 MB, and adds the date on the way out, for the app's `items.original` route. The
  stored original never changes, and a date guessed from the album or the upload is never added.
- **Analytics:** each item processed (or reprocessed) sends `album_item-processed`, with its
  original's size and how long the ffmpeg job waited, downloaded, ran each step and uploaded.
- **Adding items** to an album (`AlbumsService.addItems`) is for whoever uploaded them, since it shows
  them to the album's members. They stay in any others.
- **Taking items out** of an album (`AlbumsService.removeItems`) leaves them in any others, and
  leaves them their uploader's.
- **Deleting an album** (`AlbumsService.delete`) is for its owner (`ownedBy`), and deletes none of its
  items: they stay in any others, and stay their uploader's. An upload still going into it ends up in
  its uploader's library.
- **Deleting items** (`AlbumsService.deleteItems`, or `LibraryService.deleteItems` for ones in any album
  or none) is for whoever uploaded them, and takes them out of
  every album. It removes their rows at once, and puts their files
  in `pending_deletes` in the same transaction. `DeleteObjectProcessor` then deletes those from S3,
  a few a second so a big batch doesn't slow the store down, and upkeep queues any it missed. The
  copies in the backup store stay, and so do their `item_backups` rows. An original whose backup is
  still queued is kept until that's over. Backups only copy originals, so a Live Photo's video has
  no copy once it's deleted.
- **Moving items** (`AlbumsService.moveItems`) to another album the viewer sees is for whoever
  uploaded them too, since it shows them to that album's members. An album holds each file once, so
  one the other album already has stays where it is and is returned as a duplicate. An album whose
  chosen cover leaves it goes back to its earliest item's.
- **Locks:** anything that changes what's in an album locks the items first, then the albums, each in
  order by ID ([`album-items.ts`](src/lib/store/album-items.ts)), so changes take turns and can't
  deadlock. An unfinished upload is locked before either, and a finished one after its item.
- **Extra columns:** the stores read and return only the library's own columns
  (`LibraryTables.columns`), so a project's extra ones (an embedding, say) are never loaded by
  accident. The app reads those with its own queries.
- **Kinds:** item and derivative kinds are written out in both the contracts and the db-schema lib;
  [`store/db.ts`](src/lib/store/db.ts) fails to compile if they drift.

## Commands

- Typecheck: `pnpm nx typecheck photos-library-core`
- Lint: `pnpm nx lint photos-library-core`
- Test: `pnpm nx test photos-library-core`
