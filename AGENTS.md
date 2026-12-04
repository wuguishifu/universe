# Universe Monorepo Instructions and Hints

## NestJS

- If a nest.js application is using convex, it will fail when built into the Docker image because of the buildable `@platform/convex-contracts` lib. To fix this, make sure the `webpack.config.js` is updated to include the custom `BundleBuildableLibsPlugin` from @tools/webpack/bundle-buildable-libs-plugin.
- Whenever we're making a new service that has endpoints, whenever possible we should be creating a contracts library using ts-rest and using the `@TsRestHandler` annotation for controllers. Do not use the plain decorators like `@Post` or `@Get` unless it is necessary.
- Whenever we're making a new controller that has multiple endpoints, always use multiple ts-rest annotated methods for each endpoint instead of a single endpoint with a map of endpoints.

## Web

- Always default to shadcn components from `@libs/web-ui` in any web project. Before you hand-roll a control or styled element (select, button, input, tabs, toggle, badge, card, alert, skeleton, empty state, progress bar, …), check `libs/web/ui/src/lib/ui` for it. If shadcn has the component but the lib doesn't yet, add it with `nx run web-ui:shadcn-add --args="<name>"` (not `npx shadcn add`) and export it from `libs/web/ui/src/lib/ui/index.ts`. Write a custom element only when no shadcn component fits.

## S3

- `s3-public.wuguishifu.dev` is the S3 store's public ingress. `s3.wuguishifu.dev` is reachable only inside the tailnet. A presigned URL works only at the host it was signed for, so any URL handed to a browser or other outside client must be signed for the public endpoint: Convex signs with `ALBUM_S3_PUBLIC_ENDPOINT`, and janktm-service with its `public` S3 store (`S3_PUBLIC_ENDPOINT`). Server-to-server calls keep using `S3_ENDPOINT`.
- This file is the only place that should name these hosts. READMEs, `.env.example` files and comments name the env vars instead (see Documentation below).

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
