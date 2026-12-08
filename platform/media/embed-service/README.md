# media-embed-service

Streams media for link previews from stable URLs that don't redirect. Discord's video proxy loops
on a redirect to a signed S3 URL, so a page's own redirecting media link can't be a preview's
`og:video`. This service serves the file itself instead. It's a small Go program, since it runs
next to the S3 store on a host with little memory.

## How it works

```plaintext
Discord ─► GET /embeds/<app>/<id>.mp4
           ├─► <app>'s resolver: is <id> public, and where is it?  (404 if not)
           └─► signed GET to S3, with the client's Range / If-* headers
               ◄─ 200 / 206 / 304 / 416 streamed back as is
```

- **Routes:** `GET`/`HEAD /embeds/<app>/<id>.mp4`, `GET /api/health`, `GET /api/version`.
- **Resolvers** decide what an app's IDs mean ([resolvers.go](resolvers.go)). Each returns the
  object's bucket and key, or nothing for an item that's missing or not public; both are a 404.
  - `clipper`: a cut's embed copy (or the cut itself), from clipper-service's
    `GET /api/cuts/:cutId/embed-object` (with its API token), which answers only for public cuts
    ([cuts.router.ts](../../../projects/clipper/contracts/src/lib/routers/cuts.router.ts)).
  - To add an app, write a resolver and register it in [main.go](main.go).
- **Caching:** a resolver's answer is reused for a minute, since a player makes several range
  requests per play. Only finds are cached, so an item made public plays at once and one made
  private stops within about a minute. Responses carry `Cache-Control: public, max-age=60`; 404s
  are `no-store`.
- **Not a ts-rest service:** it has one public route and no TypeScript callers, so there's no
  contracts lib. It calls clipper-service's route over plain HTTP.
- **Health check:** the image has no shell, so `embed-service healthcheck` checks `/api/health`
  (the Dockerfile's `HEALTHCHECK` runs it).

## Environment

See [.env.example](.env.example): `CLIPPER_SERVICE_URL` and `CLIPPER_API_TOKEN`, the `S3_*`
store to read from, and `PORT` (default 8080). Its S3 key should only be able to read the buckets embeds are in.

## Commands

- `nx serve media-embed-service`, with `nx setup environment` first (it reads `.env.local`).
- `nx test media-embed-service`, `nx lint media-embed-service` (gofmt and `go vet`),
  `nx build media-embed-service`.
- The image is built and published like the other server apps (`app-config.json`).
