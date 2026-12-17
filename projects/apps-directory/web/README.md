# apps-directory-web

Next.js app that serves this repo's released apps, and some released from their own repos. For now
that's only the update endpoint of the Tauri ones; it has no pages.

## How it works

- `GET /api/tauri/<identifier>/update` is what `tauri-plugin-updater` checks
  ([route.ts](src/app/api/tauri/[identifier]/update/route.ts)). It answers with the app's newest
  GitHub release for the caller's platform and channel, or 204 when the app is up to date.
- An app's releases are the ones carrying `<identifier>.update.json`, which the
  [build-tauri-apps](../../../.github/workflows/build-tauri-apps.yml) workflow uploads for every app
  with `"updater": true`, so there's no list of them here. An app released from its own repo is
  listed in [updates.ts](src/modules/tauri-updates/updates.ts), and uploads the same file.
- GitHub's answers are cached for 10 minutes ([load.ts](src/modules/tauri-updates/load.ts)). The
  workflow calls `POST /api/tauri/revalidate` after a release so apps see it straight away.
- sapphire-web served the endpoint before, and installed apps have its URL built in, so it forwards
  their checks here ([next.config.js](../../sapphire/web/next.config.js)).

## Environment

See [.env.example](.env.example).

## Commands

```sh
nx serve apps-directory-web   # port 4208
nx test apps-directory-web
```
