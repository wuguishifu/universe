# memories-dev

The memories [stack](../../../libs/stack): memories-service with ffmpeg-worker and backups-worker,
memories-web, Metro for memories-mobile, and Convex for sign-in, on a fresh Postgres (migrated),
Redis, Garage and Convex. Ctrl-C stops everything and deletes its data.

## What's in it

- **Accounts:** Alice and Bob, with `memories` grants. They sign in with the passwords printed once
  the stack is up (see [`seed.ts`](src/seed.ts)); no code is needed. Signing up someone new prints
  its code in the `convex-logs` output.
- **Data:** Alice's album of the files in [`fixtures`](fixtures), shared with Bob. The seed uploads
  them through memories-service as the web app does, so they go through the real processing, and
  the stack is up once they're ready.
- **memories-web:** `next dev`, at the address the summary prints.
- **memories-mobile:** Metro, for a dev build already on the simulator (`nx run-ios
memories-mobile`).
- **memories-service** gets a new `API_TOKEN` on every run, also printed, for its admin routes.

## Commands

```sh
nx up memories-dev
nx down memories-dev   # from another terminal, or after a crash
```

Not built yet:

- A phone on the network: Metro, Convex, Garage and memories-service are only on 127.0.0.1.
- Picking up changes to the Convex functions without restarting the stack.
