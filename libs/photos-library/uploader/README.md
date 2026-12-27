# photos-uploader

Uploads folders of photos and videos into a photos library from the command line, for imports too
big for a browser tab. They go into an album, or only into the library of whoever's signed in. It
works with any app whose service mounts [`@libs/photos-library-contracts`](../contracts/README.md)'
routes (memories-service and janktm-service), as one of its users.

## How it works

- **Sending** is the web app's own `UploadQueue`
  ([`@libs/photos-library-client`](../client/README.md)), with files read from disk
  ([`node-uploads.ts`](src/lib/node-uploads.ts)): straight to storage on presigned URLs, checksummed,
  and big files in parts. The queue is fed a few files at a time ([`sender.ts`](src/lib/sender.ts)),
  so how many there are doesn't matter.
- **What goes together** is decided within a folder ([`scan.ts`](src/lib/scan.ts)): Live Photos'
  stills and videos, and XMP sidecars, which give a file its date and aren't sent themselves. Files
  the library doesn't take are listed at the start and left out.
- **Resuming:** each file sent is written to a journal, one per album and one for the library, so the
  same command again sends only what's left, what failed, and what changed. A file is known by its
  path, size, and modified time. If it's moved, a small one is found to be a duplicate before it's
  sent, and one sent in parts only after. A file cut off partway starts over.
- **Lost connections** pause everything until the service and the storage answer again. A file that
  fails is tried once more at the end. Many failures in a row stop the run.
- **Processing** goes on after the last file is sent. `status` says how far it's got. A file that
  the service couldn't take is sent again by the next run; one deleted from the library isn't.
- **Signing in** is with the app's email and password, asked for once. The session is kept in a file
  only its owner can read, and refreshed as it's used; `logout` deletes it.
- A Mac is kept from sleeping while it runs, unless its lid is closed.

The source files are only ever read. Sessions and journals are in `~/.photos-uploader`. One upload
runs at a time.

Not built yet:

- Reading a Photos library. Export its unmodified originals to a folder first, with XMP sidecars.
- Resuming a big file from the parts already sent.

## Environment

`PHOTOS_SERVICE_URL` and `CONVEX_URL`, in `.env.local` here (see [`.env.example`](.env.example)), or
`--service-url` and `--convex-url`.

## Commands

From any directory:

```sh
bin/photos-uploader.mjs upload <folder>... --dry-run
bin/photos-uploader.mjs upload <folder>...
bin/photos-uploader.mjs status
```

`--album "<title>"` puts them in an album, and `--create` makes it. `--concurrency` is how many files
are sent at once (default 8). `--help` has the rest.

```sh
nx test photos-uploader
nx typecheck photos-uploader
nx lint photos-uploader
```
