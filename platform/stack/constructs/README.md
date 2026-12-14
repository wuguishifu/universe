# stack-constructs

Adds the platform's workers and tasks to a local [stack](../../../libs/stack): `ffmpegWorker`,
`backupsWorker` (backing up into the stack's own Garage) and `migrations` (every Postgres
migration). Each one's env is typed against its app's environment schema.

```sh
nx typecheck stack-constructs
```
