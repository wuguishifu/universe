# `@libs/photos-library-web`

A photos library's pages for a Next app: the album list, an album's grid, the full-screen viewer,
new albums, album dates, and uploads straight from the browser. They call the app's own service
(any service built on [`@libs/photos-library-core`](../core/README.md)) with the signed-in user's
Convex token, and stay fresh with its live events. The parts that don't depend on the browser (the
service client, queries, and the upload queue) are
[`@libs/photos-library-client`](../client/README.md)'s.

## How It Works

- **The service:** the app makes a client for it with `useServiceClient` from
  `@libs/photos-library-client`, with its own router.
- **`PhotosLibraryProvider`** goes in the layout above the library's pages, in a client component
  of the app's. It takes the client (it needs at least the routes of
  [`@libs/photos-library-contracts`](../contracts/README.md)), the `basePath` the pages live under,
  the app's `Mark` (for empty states), optional `albumActions` for an album's header, and `otherPaths` for the app's own pages under the same provider. It holds the QueryClient, the live events and the upload queue, so uploads keep going from page to page;
  put `UploadTray` inside it. The browser reads each file's Live Photo ID (with
  [`@libs/photos-library-media`](../media/README.md)), so a Live Photo exported as a HEIC or JPEG
  and a MOV goes up as one. It also reads XMP sidecars picked along with the files, for their dates:
  a browser can't see when a file was created, only when it was modified.
- **Pages are the app's:** Next routes have to live in the app, so each page renders one component
  from here (`AlbumList`, `NewAlbumButton`, `AlbumItems`, `ItemViewer`, `AlbumError`), at
  `<basePath>`, `<basePath>/[slug]`, `<basePath>/[slug]/[itemId]`, and the
  `@modal/(.)[itemId]` route that opens an item over the grid.
- **For an app's own pages** there are the parts those are made of: `AlbumFrame` (an album's header,
  around whatever the app shows in it) and `PageHeader`, `Timeline`, `EmptyList`, `PageLinks`, `SelectButton` and
  `SelectionBar`, `FloatingBar` (with `FloatingButton` and `FloatingSelectButton`, for buttons that stay over the
  grid as it scrolls), `UploadButton` (or `useUploadPicker`, for a button of the app's own; with no album, files go only to the uploader's
  library, if the service takes those), `ItemLightbox` (with room for `buttons` of the app's own), and `NewAlbumForm` for making an album inside
  another dialog.
- **`Timeline`** shows all of a long list in one scrolling grid, from a `TimelineSource`. What's in it,
  and where, is [`@libs/photos-library-client`](../client/README.md)'s `useTimeline`:
  - A long list has a date bar down its side, to drag or to click a date on. It stands in for the
    browser's scrollbar, which is hidden while it's there.
  - What's added while the grid is open waits behind a button.
  - Hovering an item shows a circle that starts selecting with it, unless the app turns that off
    (`selectable`).
  - A shift-click selects a range and a month's checkbox selects the month, both as the service has them
    just then, so nothing added later is selected.
  - An app can put squares of its own among the items (`renderOther`). They can't be selected, and
    don't wait to show: one can hold items that were on screen until then. It can also put a badge of its
    own on an item (`renderMark`).
- **Parts of an album:** an app whose albums have parts of their own (memories' collections) can upload
  straight into one: `UploadButton` takes the part's ID (`album.part`), and `startPartUpload` starts
  the upload on the app's own route.
- **Volume:** a video opened full screen starts at the volume the last one was left at, remembered
  in the browser's localStorage, so each app has its own.
- **Styling:** the components use the app's shadcn palette and a `font-display` font. The app adds
  `@source` for this lib to its CSS, and sets `--album-viewer-background`, what's behind an item
  opened full screen (always dark: the viewer has the `dark` class), and `--album-sticky-top`, the
  height of a header that sticks above the pages, if it has one.

## Commands

- Typecheck: `pnpm nx typecheck photos-library-web`
- Lint: `pnpm nx lint photos-library-web`
- Test: `pnpm nx test photos-library-web`
