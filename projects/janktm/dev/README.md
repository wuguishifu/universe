# janktm-dev

The janktm [stack](../../../libs/stack): janktm-service with ffmpeg-worker, backups-worker, both
embeddings-worker roles (for search) and analytics-service, janktm-web, and Convex for sign-in, on
a fresh Postgres (migrated), Redis, Garage and Convex. Ctrl-C stops everything and deletes its data.

## What's in it

- **Accounts:** Alice and Bob, with `janktm` grants. They sign in with the passwords printed once
  the stack is up (see [`seed.ts`](src/seed.ts)); no code is needed.
- **Data:** three albums of 10, 40 and 100 items (`ALBUMS` in [`seed.ts`](src/seed.ts)), so some
  fit on a page of the grid and one takes two. Each has photos and videos, uploaded by both of
  them. The files are [photos-library-seed](../../../libs/photos-library/seed)'s fixtures and
  numbered test patterns made with ffmpeg. The seed uploads them through janktm-service as the web
  app does, so they go through the real processing, and the stack is up once they're ready.
- **Search** works, but has nothing to find: its messages come from insights-discord-bot, which
  [insights-dev](../../insights/dev) runs alongside janktm.
- **janktm-web:** `next dev`, at the address the summary prints.
- **janktm-service** gets a new `API_TOKEN` on every run, also printed, for its admin routes.

## Requirements

ffmpeg, and both embedding models: `tools/scripts/embeddings/setup-embedder.sh` and
`setup-embedder.sh image`.

## Commands

```sh
nx up janktm-dev
nx down janktm-dev   # from another terminal, or after a crash
```
