# memories-mobile

The memories photo library as an iPhone app: everything someone uploaded, the albums they made or were
added to, and each photo and video full screen. It calls [memories-service](../service/README.md)
directly with the signed-in user's Convex token, like [memories-web](../web/README.md), and needs the
same `memories` grant.

## How it works

- **Sign-in** is memories-web's (`@libs/web-auth/sign-in-flow`): email and password with Convex
  Auth, sign-up for an invited email, a code to verify it, and password resets. The session is kept
  in the keychain (`expo-secure-store`). The root layout picks sign-in, "no access", or the library
  from `access.viewer.status`.
- **The library's data** comes from [`@libs/photos-library-client`](../../../libs/photos-library/client/README.md)'s
  queries. There are no live events: what's shown is refetched when a screen opens and it's over 30s
  old, when the app comes back to the front, and on pull to refresh.
- **Screens:** the system's tab bar has the library (`/`: everything the user uploaded, or only what's in
  no album) and the albums (`/albums`, and an album's grid, `/albums/[slug]`), each with a stack of its
  own ([`(tabs)`](<src/app/(library)/(tabs)/_layout.tsx>)). Rows over the albums open the user's favorites
  (`/favorites`) and every album's collections (`/collections`). The viewer (`[itemId]` under each grid's
  route) and the sheets are outside the tabs, so they cover the bar. The viewer swipes through the grid's
  items, zooms photos, and plays videos' web-playable copies.
- **The grid** ([`timeline-grid.tsx`](src/modules/library/timeline/timeline-grid.tsx)) is all of a list by
  month, laid out by `useTimeline` in `@libs/photos-library-client`. Only the rows on screen exist, and
  they load once it stops there.
  - A long one has a handle down its side while it scrolls
    ([`date-scrubber.tsx`](src/modules/library/timeline/date-scrubber.tsx)). Dragging it goes from month
    to month that has anything, with a tick for each. A month's rows are drawn before the grid jumps to it,
    since rows drawn after a jump never catch up with the finger.
  - The viewer reads the same list as the grid under it
    ([`viewed-list.ts`](src/modules/library/timeline/viewed-list.ts)), loading items around the one
    showing, so it can swipe past what the grid has loaded. More than one grid can be open, with the same
    item in each, so a grid has a name that says which one the viewer is over.
- **Favorites:** the user's own items have a heart in the viewer, and a toolbar button marks or unmarks
  what's selected. Favorites have a heart on their square, except in `/favorites`, where they all are. One
  that's unmarked there leaves the list, and the viewer goes on to the next.
- **Collections** can be seen, and their items selected, but not made or changed. An album's menu has
  whether each is one square among its items
  ([`collection-tile.tsx`](src/modules/library/collection-tile.tsx)) or everything is by itself. The viewer
  skips those squares: it counts only items, which it can before a month has loaded
  (`onlyItems` in `@libs/photos-library-client`).
- **A grid's header** has the system's own buttons
  ([`header-items.tsx`](src/modules/library/header-items.tsx)): a menu (Add Photos, an album's Share, and
  what the library or an album shows) and Select. On iOS 26 menus grow out of their button and the
  buttons blur into each other as they change, which needs header changes to be animated:
  `patches/react-native-screens.patch` does that.
- **Uploads:** Add Photos, in an album's menu or the library's (for only the library), opens the system
  photo picker, which hands over the original files (HEIC and video as they are, a Live Photo's still and
  video, iCloud originals downloaded). `patches/expo-image-picker.patch` makes the picker recognize Live
  Photos, which it otherwise hands over as stills. They go through `@libs/photos-library-client`'s upload queue, like the
  web's, with the phone's own `UploadPlatform`
  ([`native-uploads.ts`](src/modules/upload/native-uploads.ts)): checksums, part copies and Live Photo IDs are native
  ([`modules/file-ranges`](modules/file-ranges), Swift, off the JS thread), and PUTs are upload tasks
  on a background URL session. A tray follows each file until it's in its album, polling `statuses`
  (there are no live events), and refreshes the album and the library once its new items are ready. The
  screen stays awake while files send, since leaving the app stops the queue.
- **New albums:** the album list's **+** asks for a title; the album is the user's.
- **Sharing:** Share in an album's menu opens who it's shared with
  ([`@projects/memories-client`](../client/README.md), like memories-web's Share): its owner adds
  anyone with a `memories` grant and removes members, and a member can leave.
- **Selecting:** Select, or holding an item down, starts selecting. The finger that held it down can
  drag on from there; after that, dragging sideways across the grid selects everything from where it
  started to the finger, scrolling at the edges
  ([`use-drag-select.ts`](src/modules/library/timeline/use-drag-select.ts)). The trash button and the header's
  menu delete what's selected, from every album and for everyone. The confirmation is the system's
  action sheet, coming out of the button it was asked from
  ([`modules/bar-button-sheet`](modules/bar-button-sheet), Swift).
  A toolbar takes the tab bar's place meanwhile.
- **Moving and adding:** an album's Move to Album, and Add to Album in the library and favorites,
  open a sheet of albums over the grid
  ([`album-picker-sheet.tsx`](src/modules/library/album-picker-sheet.tsx)). Picking one, or making one
  there, puts what's selected in it.
- **Saving:** the viewer's save button downloads the item's original and adds it to Photos, asking
  only to add to the library, never to read it. An original with no date of its own comes from
  memories-service, which puts it in, so Photos files it under the right day.

## Releases

A merge to main that affects the app releases it from
[`build-mobile-apps`](../../../.github/workflows/build-mobile-apps.yml), the same way as
[sapphire-mobile](../../sapphire/mobile/README.md#building), with
[wuguishifu/local-builds](https://github.com/wuguishifu/local-builds) and the settings in
[`local-build.json`](local-build.json):

- **The native fingerprint hasn't changed** since a build of `eas.json`'s `production` profile: an
  over-the-air update, published from a Linux runner. The app downloads it on one launch and applies
  it on the next.
- **It has changed:** a new build, made with `eas build --local` on one of GitHub's macOS runners and
  submitted to App Store Connect, for TestFlight.

Each build, update and failure is reported to devices through sapphire-web's
`POST /api/notifications`. Builds and updates read the `EXPO_PUBLIC_*` variables below from the
project's `production` environment on EAS.

## Environment

From `environment-config.json` (`nx setup environment`); see [`.env.example`](./.env.example).

| Variable                           |                                                                                |
| ---------------------------------- | ------------------------------------------------------------------------------ |
| `EXPO_PUBLIC_CONVEX_URL`           | Convex, for sign-in and the grant                                              |
| `EXPO_PUBLIC_MEMORIES_SERVICE_URL` | memories-service's base URL; a phone (not the simulator) can't use `localhost` |

## Commands

Needs Xcode. `ios/` is generated and gitignored.

- Run on the simulator: `pnpm nx run-ios memories-mobile`
- Start Metro for a build that's already installed: `pnpm nx start memories-mobile`
- Typecheck: `pnpm nx typecheck memories-mobile`
- Lint: `pnpm nx lint memories-mobile`
