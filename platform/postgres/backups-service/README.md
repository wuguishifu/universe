# postgres-backups-service

Backs up the Universe Postgres database to an S3 bucket on a schedule, keeping the rows of only the
tables a config file allows. It serves a status page ([postgres-backups-web](../backups-web)) and
sends alerts through notifications-service.

> [!WARNING]
> It has no authentication: anyone who can reach it can see the backups and start one. Don't
> expose it publicly.

## How it works

```plaintext
job scheduler (one per schedule, in Redis)
  └► backup job ─► list tables ─► sort by tables.include / tables.exclude
                 └► pg_dump --format=custom --exclude-table-data=<every table not allowed>
                      └► streamed to <prefix><database>-<time>.dump (multipart, nothing on disk)
                 └► <prefix><database>-<time>.json, the manifest, once the dump is complete
                 └► checks
check job (every 15 minutes) ─► checks
```

- **Every backup has the whole schema.** Only allowed tables have their rows in it, so a restore
  gives a complete database where the rest are empty. `exclude` wins over `include`. A table in
  neither list is left out too, but it's reported as unclassified, so a new table isn't missed
  silently.
- **Retention is up to the bucket.** Each schedule writes under its own prefix, so give each prefix
  a lifecycle rule. The service never deletes anything.
- **Alerts** go to the `alerts` channel. The same alert repeats at most once per
  `alerts.repeatAfter`, and is sent again as soon as it next holds once it's cleared. They're sent
  when:
  - everything in the bucket (including objects this service didn't write) reaches
    `alerts.totalSizeWarning`;
  - a schedule's latest backup is older than its `alertAfter`;
  - there are unclassified tables, or the config has problems: a pattern that matches no table, or
    a foreign key from a backed-up table into one whose rows aren't, which would fail a restore.
- **A backup that fails** is retried 3 times, a minute apart and then two. If it still fails it's
  kept as a dead letter ([`@libs/nest-dead-letter`](../../../libs/nest/dead-letter)), which sends
  its own alert.
- **The manifest** ([schema](../backups-contracts/src/lib/manifest.ts)) records the dump's SHA-256,
  the server and `pg_dump` versions, the extensions, and which tables have rows. The page and
  `nx db:restore-backup postgres-utils` read it.

## Config

The tables, schedules and alerts are in a YAML file at `BACKUP_CONFIG_PATH`, read at startup:
restart the service after changing it. A bad file stops the service at startup.
[`backup-config.example.yaml`](backup-config.example.yaml) has every option.

## Environment

See [`.env.example`](.env.example). The database user needs to read every table, as `pg_dump` does.
`pg_dump` must be at least the server's major version. The image installs it for `PG_MAJOR`, a
build argument.

## Development

```sh
nx serve postgres-backups-service   # the API, on port 3016
nx dev postgres-backups-web         # the page, proxying /api to the service
nx test postgres-backups-service
```

To restore a backup, see [postgres-utils](../utils/README.md#restoring-a-backup-from-the-bucket).
