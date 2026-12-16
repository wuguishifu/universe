# memories-mobile

The memories photo library as an iPhone app: the albums someone made or was added to, an album's
photos and videos, and each one full screen. It calls [memories-service](../service/README.md)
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
- **Screens:** the album list (`/`), an album's grid (`/albums/[slug]`), which loads more as it
  scrolls, and the viewer (`/albums/[slug]/[itemId]`), which swipes through the grid's items, zooms
  photos, and plays videos' web-playable copies.

- **Uploads:** an album's **+** opens the system photo picker, which hands over the original files
  (HEIC and video as they are, a Live Photo's still, iCloud originals downloaded). They go through
  `@libs/photos-library-client`'s upload queue, like the web's, with the phone's own
  `UploadPlatform` ([`native-uploads.ts`](src/modules/upload/native-uploads.ts)): checksums and
  part copies are native ([`modules/file-ranges`](modules/file-ranges), Swift, off the JS thread),
  and PUTs are upload tasks on a background URL session. A tray follows each file until it's in its
  album, polling `statuses` (there are no live events), and refreshes the album once its new items
  are ready. The screen stays awake while files send, since leaving the app stops the queue.
- **New albums:** the album list's **+** asks for a title; the album is the user's.
- **Sharing:** an album's people button opens who it's shared with
  ([`@projects/memories-client`](../client/README.md), like memories-web's Share): its owner adds
  anyone with a `memories` grant and removes members, and a member can leave.
- **Selecting:** an album's select button, or holding an item down, starts selecting; the bottom bar
  deletes what's selected for everyone.
- **Saving:** the viewer's save button downloads the item's original and adds it to Photos, asking
  only to add to the library, never to read it.

## Releases

A merge to main that affects the app runs [`.eas/workflows/build.yml`](.eas/workflows/build.yml) on
EAS: an over-the-air update when a store build with the same native fingerprint exists, and
otherwise a new build (`eas.json`'s `production` profile), submitted to TestFlight. EAS builds and
updates read the `EXPO_PUBLIC_*` variables below from the project's `production` environment on
EAS.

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
