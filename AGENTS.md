# Universe Monorepo Instructions and Hints

## Dependencies

- Every external dependency version lives in the `catalog` in `pnpm-workspace.yaml`. Packages, the root included, reference it as `"catalog:"`, never `"*"` or their own range. Workspace packages use `"workspace:*"`.
- `catalogMode: strict` makes `pnpm add <pkg>` write new packages into the catalog for you, and reject a range that conflicts with the catalog. To bump a version, edit the catalog entry and run `pnpm install`.

## NestJS

- If a nest.js application is using convex, it will fail when built into the Docker image because of the buildable `@platform/convex-contracts` lib. To fix this, make sure the `webpack.config.js` is updated to include the custom `BundleBuildableLibsPlugin` from @tools/webpack/bundle-buildable-libs-plugin.
- Whenever we're making a new service that has endpoints, whenever possible we should be creating a contracts library using oRPC (`oc` from `@orpc/contract`) and using the `@Implement` annotation from `@orpc/nest` for controllers. Do not use the plain decorators like `@Post` or `@Get` unless it is necessary.
- Whenever we're making a new controller that has multiple endpoints, always use a separate `@Implement` method for each endpoint instead of a single method that implements a whole router.
- An app with `@Implement` controllers imports `createOrpcModule()` from `@libs/nest-orpc`. Without it, a Nest exception thrown in a handler becomes a 500, clients can't read the message of one thrown in a guard, and unexpected errors aren't logged.
- oRPC contracts and clients (`projects/thermo-automation` is the example to copy):
  - Start a contract from `oc.$route({ inputStructure: 'detailed' })`, so a route's input is `{ params, query, body }`. Paths take params as `{id}`, and a success status other than 200 is set with `successStatus`.
  - Declare the errors a route answers with in `.errors({ NOT_FOUND: {} })` and throw them (`errors.NOT_FOUND({ message })`, or `new ORPCError('NOT_FOUND', ...)` in a helper). Extra fields go in the error's `data`, because clients don't recognize an error body with other top-level fields.
  - What a handler returns is checked against `.output(...)`: fields the schema doesn't have are dropped, and a mismatch is a 500.
  - Call services with `OpenAPILink` from `@orpc/openapi-client/fetch`, never `RPCLink`, so the APIs stay plain HTTP.
- Older services still use ts-rest, which is no longer maintained. Keep to it when changing one of them, unless the change is to migrate it, and don't use it in anything new.

## Web

- Always default to shadcn components from `@libs/web-ui` in any web project. Before you hand-roll a control or styled element (select, button, input, tabs, toggle, badge, card, alert, skeleton, empty state, progress bar, …), check `libs/web/ui/src/lib/ui` for it. If shadcn has the component but the lib doesn't yet, add it with `nx run web-ui:shadcn-add --args="<name>"` (not `npx shadcn add`) and export it from `libs/web/ui/src/lib/ui/index.ts`. Write a custom element only when no shadcn component fits.
- For data fetching in React, use TanStack Query (`@tanstack/react-query`). Don't use RTK Query, even in an app that already uses Redux.

## S3

- `s3-public.wuguishifu.dev` is the S3 store's public ingress. `s3.wuguishifu.dev` is reachable only inside the tailnet. A presigned URL works only at the host it was signed for, so any URL handed to a browser or other outside client must be signed for the public endpoint: Convex signs with `CLIPPER_S3_PUBLIC_ENDPOINT`, and janktm-service with its `public` S3 store (`S3_PUBLIC_ENDPOINT`). Server-to-server calls keep using `S3_ENDPOINT`.
- This file is the only place that should name these hosts. READMEs, `.env.example` files and comments name the env vars instead (see Documentation below).

## Queues and Jobs

- Service-to-service work goes through BullMQ queues by default. Use HTTP only when the caller needs a synchronous answer.
- Every service uses one Redis, so any service can queue a job for another. BullMQ flows depend on this: all queues in a flow have to share a Redis.
- A queue is defined by a `*_QUEUE_CONFIG` entry (queue name, job name, zod `jobSchema`, optional `resultsSchema`) in the owning project's contracts lib, and processed with `@UniverseProcessor`.
- To have another service run jobs and get the result back, chain the jobs with `FlowClient` from `@libs/queue` (`libs/queue/src/lib/flow`):
  - **Pipe (default):** `flows.addPipe({ idempotencyKey, steps: [...] })` when every job has at most one child. List the steps in the order they run and end with `pipeEnd(...)`, your own job. Build steps with a service client's `step()` (e.g. `ffmpeg.step(request)`) or `jobStep(...)` for your own jobs. The compiler checks that each step reads what the step before it returns.
  - **Flow:** `flows.addFlow` when a job waits on several children at once.
  - **Bulk:** `flows.addFlows` adds many flows in one round trip. There is no bulk pipe.
  - Leave existing `addFlow`/`addFlows` call sites as they are unless asked to convert them.
- Things that break flows:
  - `idempotencyKey` becomes every job's ID, so two jobs in the same queue (e.g. two ffmpeg steps) each need their own `jobId`.
  - A queue's registered `defaultJobOptions` don't apply to jobs added through a flow or pipe. Pass `attempts`, `backoff` and so on in the step's options.
  - A job reads its children's results with the service client's `getResult(job)`, and only from direct children.
- A new service whose jobs others chain should expose a client in `platform/<service>/client-nest` built on `defineFlowService`, with `child()`, `step()` and `getResult()`.

## Documentation

READMEs, docs, `.env.example` files and code comments describe this repo's
code, and nothing outside it. A reader with only this repo should be able to
follow them.

- **Leave out where things run.** Don't name machines, clusters, networks, hosting providers, ingress/tunnels, or other repos (the homelab repo, k8s manifests, ArgoCD). Write "the worker runs natively for hardware encoders", not "runs on the Mac mini".
- **Leave out real secrets locations and URLs.** No secret-manager paths, no project IDs, no deployed domains. Point to `environment-config.json` (`secretsPaths`) and `.env.example`, and name the env var (`AUTHELIA_URL`, not `https://auth.example.dev`).
- **Leave out personal details.** No real people's names, institutions, accounts, employers, or local paths (`/Volumes/...`). Use neutral examples (`alice,bob,charlie`, `example.com`, `<clips dir>`).
- **Leave out dated facts and history.** No "as of <date>", price changes, former names, or plans ("once we move X"). Describe what the code does now. A planned feature goes in a short "Not built yet" list.
- **Do mention dependencies the code really has.** If the code calls Tailscale, Plaid, Convex or Authelia, name them by what the code does ("delegates sign-in to an OIDC provider (Authelia, `AUTHELIA_*`)"). Leave out how they're deployed.
- **Keep READMEs short and in this order:** what it is (1–3 sentences), how it works (a diagram or bullets if it's not obvious), environment (variables, or a link to `.env.example`), and the `nx` commands to run and test it. Leave out prod rollout checklists.
- **Keep docs accurate.** When code changes behavior, routes, env vars or schema, update the README or comment in the same change. Link to the source file rather than copying its contents (e.g. a schema table).
- **Comments explain why, not where.** "Convex can't be assumed to reach this service, so it subscribes out" rather than "it's Tailscale-only".
