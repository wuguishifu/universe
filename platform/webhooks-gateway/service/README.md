# webhooks-gateway-service

Gets development webhooks to dev instances. Providers are pointed at the gateway's public URL
(behind a Cloudflare tunnel); each dev instance registers where it can be reached, and the gateway
forwards every webhook to every instance registered for that service. It runs in the cluster, so it
can reach instances anywhere on the tailnet.

## How it works

```plaintext
provider ──► https://webhooks-gateway.wuguishifu.dev/webhooks/finance-service/refresh-transactions?x=1
               │
               ▼
             webhooks-gateway-service
               1. SCAN webhooks-gateway:service-registry:finance-service:*  →  one key per instance
               2. one job per instance on the webhooks-gateway-forward queue, then 200
               3. ForwardWebhookProcessor: same method, headers and raw body to
                  <serviceBaseUrl>/refresh-transactions?x=1

dev instance ──► POST /register   { serviceName, serviceBaseUrl, uid }   every 30s
                 POST /deregister { serviceName, uid }                   on shutdown (optional)
```

| route                         |                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------- |
| `ANY /webhooks/:service/*`    | queues the webhook for every registered instance of `:service`; always 200      |
| `POST /register`              | sets `service-registry:<serviceName>:<uid>` to `serviceBaseUrl` for 35s (token) |
| `POST /deregister`            | deletes that key now instead of waiting for it to expire (token)                |
| `GET /api/health`, `/version` |                                                                                 |

**Registering:** `/register` and `/deregister` need `Authorization: Bearer <API_TOKEN>`; the
gateway is public, and anyone who could register could receive webhooks or point the gateway at
anything in the cluster. Registrations expire after `REGISTRATION_TTL_SECONDS` (35s), so an
instance calls `/register` every `REGISTRATION_HEARTBEAT_MS` (30s), and one that stops just drops
out. `serviceName` and `uid` are letters, digits, `-` and `_`. The contract is in
[webhooks-gateway-contracts](../contracts/src/lib/root.ts).

**Receiving:** `/webhooks/...` bodies are never parsed: whatever the content type, even malformed
JSON, the exact bytes are forwarded, so signatures still verify (see
[body-parsers.ts](src/app/body-parsers.ts)). Headers are forwarded minus hop-by-hop ones, `Host`
and `Content-Length`. The response is 200 once the jobs are queued, including when no instance is
registered (the webhook is dropped); it's a 500 only if Redis is down, so the provider retries.

**Forwarding:** each job is one webhook for one instance, so a slow or broken instance doesn't hold
up the others. Before each attempt the processor checks the instance is still registered at the
same URL and skips the job if not. Network errors, 5xx, 408 and 429 are retried twice (5s, then
10s); any other 4xx fails the job straight away. Redirects aren't followed. Every failed attempt is
logged.

## Setup

1. Environment (see [.env.example](.env.example)): `REDIS_URL` and `API_TOKEN`.
2. `nx setup environment`, then `nx serve webhooks-gateway-service` (port 3014).
3. In the cluster: see `manifests/webhooks-gateway-service/README.md` in homelab. The whole
   hostname is a Cloudflare Tunnel route, so dev instances register through the public URL too;
   `API_TOKEN` is what keeps registering private.

Nest apps register with [webhooks-gateway-client-nest](../client-nest/src/lib/webhooks-gateway-client.module.ts)
(`WebhooksGatewayClientModule`), which heartbeats `/register` and deregisters on shutdown. The app
decides whether to import it, e.g. only in development.

A dev instance's `serviceBaseUrl` is fetched from the pod, so use the machine's Tailscale IP (pods
can't resolve MagicDNS names unless CoreDNS is set up for it), and listen on `0.0.0.0`.

`nx test webhooks-gateway-service` covers URL splitting and header filtering.
