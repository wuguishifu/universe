# stack

Runs a project and everything it needs on this machine with one command, on fresh data stores that
are deleted when it stops. A stack is defined in TypeScript: data stores run in Docker, and services
run natively through nx, so they reload on file changes as they do under `nx serve`.

## How it works

`up` runs these steps in order. Ctrl-C (or the `down` target) stops every process and removes the
containers with their data.

1. Picks a host port for every store and service: a preferred one when it's free, otherwise any.
2. Works out each process's env and checks it against its env files (see below).
3. Starts the stores with docker compose (project `stack-<name>`, published on 127.0.0.1 only)
   and gets them ready: databases, Garage's layout, key, buckets and CORS, and Convex's environment
   variables and auth keys.
4. Builds the services' projects once (unless a service opts out with `build: false`), then runs
   the tasks (such as migrations) in order.
5. Starts the services, each once those it runs `after` are ready. One that crashes before it's
   ready stops the stack.
6. Runs the seeds, functions that make data through the services' own APIs, then prints where
   everything is.

Each process gets the runner's own env (so `PATH` and anything exported in your shell), with its
definition's env and `ENVIRONMENT=development` laid over it. The stack's values are made for each
run (ports, tokens, Garage's key), so nothing is shared with a deployed environment; only keys for
outside services (see below) come from you. A key your
shell exports and the definition leaves out does reach the process, and isn't checked.

**Env files.** The `.env.local` files that `nx setup environment` writes point at a deployed
environment, and a process would still read any key the stack leaves out. So `up` refuses to start
while any env file a process could read (see [`guard.ts`](src/lib/runner/guard.ts)) sets a key the
stack doesn't. Set the key in the process's env, or `unset()` it if the process doesn't use it.
The workspace root's `.env` isn't checked: it holds this machine's own settings.

**Cleanup.** The runner keeps what it started in `tmp/stack/<name>/state.json`. A watchdog outside
its process tree cleans up if the runner dies without doing so, e.g. when nx kills the task's
process tree on Ctrl-C. `up` also clears anything an earlier run left behind.

## Writing a stack

A stack is a file whose default export is `defineStack()`. Resources and services expose their
addresses (`postgres.url()`, `redis.url`, `service.url`) and the env they're read from
(`redis.env()`, `s3.env()`, matching the secrets paths `platform/redis` and `platform/s3`). Read
those inside `env` functions, which run once every port is picked.

- **Convex** (`s.convex()`) is a self-hosted backend with its own admin key and Convex Auth
  signing keys. `convex.run()` calls any function as an admin and `convex.call()` calls a public
  one as a client would, which is how seeds make accounts and sign in.
- **CORS** for browser uploads: `s3.cors(bucket, () => [origin])`.
- **Seeds** (`s.seed(name, fn)`) run in the runner once every service is ready. A seed can run
  an nx target, such as a project's own seed script, with `run(project, target, { env })`.
- **Outside services' keys** (`s.external('GEMINI_API_KEY', { for })`), which a stack can't make,
  come from `STACK_<key>` in the root `.env` (or the shell), and reach the app as `<key>`. Without
  one the stack still starts, passing a `placeholder` (or an empty value), and its summary lists
  what's off; `required: true` refuses to start instead. They're prefixed so the root `.env`
  doesn't give them to every nx task, and because nx drops a value equal to the root `.env`'s.
- **Tools in `bin/`**: `s.workspaceRoot` is where the workspace is, for constructs that check
  what's installed there.

```ts
export default defineStack('example', (s) => {
  const postgres = s.postgres();
  const redis = s.redis();
  const s3 = s.garage({ buckets: ['example'] });

  migrations(s, { postgres }); // from @platform/stack-constructs
  ffmpegWorker(s, { redis, s3 });

  const port = s.port(3020);
  s.serve('example-service', {
    port,
    env: (): SchemaEnv<typeof environmentSchema, 'PORT'> => ({
      PORT: port.value,
      API_TOKEN: s.secret(),
      ...postgres.env(),
      ...redis.env(),
      ...s3.env(),
    }),
  });
});
```

`SchemaEnv` types an env against the app's zod environment schema, imported with `import type`:
a key the schema requires is required, and an unknown key is a type error. Constructs for an app
(a function that adds it to a stack) live in its project's `dev` folder, and those for the platform
workers in [`@platform/stack-constructs`](../../platform/stack/constructs).

Give each stack `up` and `down` targets that run [`src/cli.ts`](src/cli.ts), as
[`memories-dev`](../../projects/memories/dev/project.json) does.

## Requirements

Docker, and whatever the services need natively (e.g. ffmpeg for ffmpeg-worker). Services reload
on file changes through the nx daemon; if `nx daemon` says it's disabled, run `nx reset`.

Not built yet:

- Reaching a stack from another device, such as a phone: everything is published on 127.0.0.1.

## Commands

```sh
nx test stack
nx up memories-dev
nx down memories-dev
```
