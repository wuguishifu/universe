# stack-constructs

Adds the platform's workers and tasks to a local [stack](../../../libs/stack): `ffmpegWorker`,
`backupsWorker` (backing up into the stack's own Garage), `embeddingsWorker` (either role, with
the models `tools/scripts/embeddings/setup-embedder.sh` installs into `bin/`),
`transcriptionWorker` (with the whisper-cli and model
`tools/scripts/transcription/setup-whisper.sh` installs), `analyticsService`, `webhooksGateway` (for apps that register with it in development) and
`migrations` (every Postgres migration). Each one's env is typed against its app's environment schema.

For Convex (platform/convex/app):

- `convexFunctions` pushes the functions once, before any service starts, with `convex deploy`.
  `convex dev` would rewrite platform/convex/app's `.env.local`, so changes need a restart.
- `convexLogs` streams the functions' logs.
- `convexDeploymentEnv` is what the deployment needs set, including `SEED_ACCOUNTS=true`, which
  lets `createAccount` make verified accounts with grants (`access/seed.ts`).
- `signIn` signs in with a password and returns the session's JWT, for calling services as a user.

```sh
nx typecheck stack-constructs
```
