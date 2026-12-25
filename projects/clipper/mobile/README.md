# clipper-mobile

Clipper as an iPhone app: the signed-in user's clips, to search, watch and share, and their profile
and settings. It calls [clipper-service](../service/README.md) directly with the user's Convex
token, and needs the same `clipper` grant as [clipper-web](../web/README.md).

## How it works

- **Sign-in** is clipper-web's (`@libs/web-auth/sign-in-flow`): email and password with Convex Auth,
  sign-up for an invited email, a code to verify it, and password resets. The session is kept in the
  keychain (`expo-secure-store`). The root layout picks sign-in, "no access", or the library from
  `access.viewer.status`.
- **Clips** (`/`) come from [`@projects/clipper-client`](../client/README.md)'s queries, which load
  more as the list scrolls. The search bar searches titles and what's said; a clip that matched by
  what's said opens at that line. The filters button opens a sheet with the order (or, in a search,
  exact words), category and game. What's shown is refetched when the app comes back to the front
  and it's over 30s old, and on pull to refresh.
- **A clip** (`/clips/[cutId]`) plays its video, and lets its owner share its clipper-web link, make
  it public or private, rename it and delete it.
- **Profile** (`/profile`) has the user's display name (`users.setDisplayName` in Convex), which is
  the account's: every app that shows one shows it. Their picture is their initial.
- **Settings** (`/settings`) are clipper-service's, the same ones as on clipper-web.

The app shares its bundle identifier with clipper-desktop's identifier. Its link scheme is its own
(`clipper-mobile`), since `clipper` is how clipper-web's desktop sign-in opens clipper-desktop.

Not built yet: profile pictures, originals.

## Releases

Run [`release-mobile-app`](../../../.github/workflows/release-mobile-app.yml) by hand and choose how
far to bump the version. It builds `eas.json`'s `production` profile with
[wuguishifu/local-builds](https://github.com/wuguishifu/local-builds) and the settings in
[`local-build.json`](local-build.json), and submits it to TestFlight. There are no over-the-air
updates, so a merge releases nothing. Builds read the `EXPO_PUBLIC_*` variables below from the
project's `production` environment on EAS.

## Environment

From `environment-config.json` (`nx setup environment`); see [`.env.example`](./.env.example).

| Variable                          |                                                                               |
| --------------------------------- | ----------------------------------------------------------------------------- |
| `EXPO_PUBLIC_CONVEX_URL`          | Convex, for sign-in, the grant and the display name                           |
| `EXPO_PUBLIC_CLIPPER_SERVICE_URL` | clipper-service's base URL; a phone (not the simulator) can't use `localhost` |
| `EXPO_PUBLIC_CLIPPER_WEB_URL`     | clipper-web's origin, which share links point at                              |

## Commands

Needs Xcode. `ios/` is generated and gitignored.

- Run on the simulator: `pnpm nx run-ios clipper-mobile`
- Start Metro for a build that's already installed: `pnpm nx start clipper-mobile`
- With everything it needs, on fresh data: `pnpm nx up clipper-dev`
- Typecheck: `pnpm nx typecheck clipper-mobile`
- Lint: `pnpm nx lint clipper-mobile`
