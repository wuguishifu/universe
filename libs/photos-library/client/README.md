# `@libs/photos-library-client`

The parts of a photos library's client that don't depend on a platform: the service client,
TanStack Query hooks for albums and items, and the upload queue. Both the web pages
([`@libs/photos-library-web`](../web/README.md)) and a React Native app can use it. It doesn't use
the DOM.

## How It Works

- **`useServiceClient(router, baseUrl)`** makes an oRPC client for the app's service with the
  app's own router, sending the signed-in user's Convex token (`useAuthToken`). An answer that isn't
  a success is thrown as an `ORPCError`, with its `status` and `code`. Anything typed
  against its router works with it, so the app can call its own routes beside the library's.
- **Queries** (`useAlbums`, `useAlbum`, `useAlbumItems`, `useAlbumTimeline`, `useAlbumItem`, `useUploadStatuses`,
  `useCreateAlbum`, `useSetAlbumDate`) read the service from `PhotosLibraryServiceContext`, which
  the platform's provider fills in, under a `QueryClientProvider`. `albumKeys` are their keys, by
  what changes them, for invalidating. Media URLs are signed for a window, so media queries are
  keyed by it (`useSigningWindow`) and refetch before they expire. `dropAlbumItems` takes items that
  left an album out of its loaded pages at once.
- **Long lists** (`TimelineSource`): how a grid that never loads all of a list reads one: how many items
  each month has (`timelineMonths`), a page of a month, and the squares in a range or a month. An app's
  own can have squares that aren't items among them (`TimelinePage`'s `order`).
- **`useTimeline`** says what such a grid draws, for each platform to draw and scroll its own way:
  - Everything is square, so how many each month has is enough to lay out the whole list
    ([`layout.ts`](src/lib/timeline/layout.ts)), at the platform's `GridSizes`. Only the rows on screen
    are given, and they load once they've stayed there a moment, so nothing scrolled past does.
  - What's on screen never moves by itself. What's added while the grid is open waits to be asked for
    ([`shown.ts`](src/lib/timeline/shown.ts)), and what's deleted goes at once. `samePlace` says where
    to scroll to when something above goes.
  - A month that turns out to have more than was read (someone added to it since) has the months read again.
  - `onlyItems` leaves an app's own squares out, for a viewer that goes from item to item.
  - `dateStops` places the months on a date bar that's dragged from one to the next, far enough apart to
    stop at each.
- **Selecting** (`useItemSelection`): which of a grid's items are selected, by ID, to do something with
  them all. Each platform draws its own.
- **`UploadQueue`** sends files straight to storage on presigned URLs (big ones in parts), each PUT
  signed with its CRC64NVME, and `complete`s them with the service (`createUploadsApi`). Anything
  that depends on the platform comes from its `UploadPlatform`: describing a file, checksumming a
  byte range (`crc64nvme` does the math), PUTting a byte range with progress, and whether the app is
  hidden, since phones drop requests then. A platform that can read a file's Live Photo ID
  (`contentIdentifier`) gets a Live Photo's HEIC or JPEG and its MOV sent as one upload: files are
  paired by name as they're added (`livePhotoCandidates`), and sent together only if their IDs
  match. If what's picked is the photo itself, `describe` gives its video (`motion`), and the still goes up
  alone if the two don't match. One that can read XMP sidecars (`sidecars`) gets a file's date from the sidecar added with
  it under the same name (`IMG_1.xmp` or `IMG_1.JPG.xmp` for `IMG_1.JPG`). The sidecar itself isn't sent.
  It sends three files at once unless it's told otherwise. A destination can be a part of an album
  (`part`), which starts on the app's own route (`createUploadsApi`'s `startInPart`).
- **An upload tray's state** (`useUploadRows`, `summarizeUploads`): each file's status, from the
  queue while it sends and from the service's `statuses` while it's processed, and what the tray's
  header says. A client without live events passes `pollMs` to follow the statuses. Each platform
  draws its own tray.
- **Formatting** (`format.ts`) and album error messages (`describeAlbumError`) are shared, so every
  client words things the same way.

## Commands

- Typecheck: `pnpm nx typecheck photos-library-client`
- Lint: `pnpm nx lint photos-library-client`
- Test: `pnpm nx test photos-library-client`
