# dead-letters

Looks after dead letters: BullMQ jobs that failed for good (out of attempts, or an
`UnrecoverableError`). Workers that use [`@libs/nest-dead-letter`](../../../libs/nest/dead-letter)
keep them in Postgres (`queue.dead_letter_jobs`) and send a notification for each, since BullMQ
deletes failed jobs after an hour.

`UNIVERSE_DB_CONNECTION_STRING` and `REDIS_URL` come from this folder's `.env.local`, which
`nx setup environment` writes from Infisical's `platform/postgres` and `platform/redis`. Both are
Tailscale-only in production.

```sh
node tools/scripts/dead-letters/dead-letters.mjs list
node tools/scripts/dead-letters/dead-letters.mjs list --queue backup-queue --all
node tools/scripts/dead-letters/dead-letters.mjs show 12

# add the jobs to their queues again, as they were added (with a new job ID)
node tools/scripts/dead-letters/dead-letters.mjs replay 12 13

# done with them some other way
node tools/scripts/dead-letters/dead-letters.mjs dismiss 12 --reason "source was deleted"
```

A job that ran as a flow's child (`list` marks it "flow child") can't be replayed here. Its parent
has already run, so a new job's result would reach nothing. Retry it through the parent's app
instead, then dismiss it. For janktm's backups, that's janktm-service's
`POST /api/backups/retry` with `{ "failed": true }` (or `{ "stuck": true }`, or `{ "itemIds": [...] }`).
