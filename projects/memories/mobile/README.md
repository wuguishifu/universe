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

Not built yet: uploads, new albums, sharing, saving an original to the phone, and TestFlight builds.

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
