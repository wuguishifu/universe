# memories-dev

The memories [stack](../../../libs/stack): memories-service with ffmpeg-worker and backups-worker,
on a fresh Postgres (migrated), Redis and Garage. Ctrl-C stops everything and deletes its data.

memories-service gets a new `API_TOKEN` on every run, printed once the stack is up. The stack has
no Convex, so only its admin routes work.

```sh
nx up memories-dev
nx down memories-dev   # from another terminal, or after a crash
```

Not built yet:

- Convex, and signing in as a seeded user
- Seed data
- memories-web and memories-mobile's Metro server
