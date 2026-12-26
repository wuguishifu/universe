# mcp-service

An MCP server exposing tools for the universe apps, which it calls through their oRPC or ts-rest contracts.
It's also an OAuth 2.1 authorization server for its clients, and delegates the sign-in itself to
an upstream OIDC provider.

## How it works

```plaintext
POST /oauth/register     dynamic client registration (RFC 7591); redirect URIs must be loopback or
                         in ALLOWED_REDIRECT_URIS
GET  /oauth/authorize    checks the client, redirect URI and PKCE, then redirects to the OIDC provider
GET  /oauth/callback     swaps the provider's code for the user's `sub` and redirects to the client
                         with a code of its own
POST /oauth/token        that code (with the PKCE verifier) or a refresh token ─► an access token
                         (1 hour) and a new refresh token (30 days; the old one is spent)
ALL  /mcp                bearer token ─► a fresh McpServer with the tools its user can use
GET  /.well-known/oauth-authorization-server, /.well-known/oauth-protected-resource/mcp
```

Tokens are opaque random strings, stored in Redis under their SHA-256 (`MCP_REDIS` in
[redis-keys.ts](src/config/redis-keys.ts)). Each sign-in is a grant, and every token issued from it
carries the grant's id, so deleting the grant revokes the connection. Codes and refresh tokens are
single use; replaying a spent one revokes its grant. `/mcp` is stateless (`createMcpHandler` from
`@modelcontextprotocol/server`, a server per request). Every tool call is logged with the user's `sub` and the client id.

## Tools

Each project keeps its tools in its own lib (`projects/<project>/mcp`), exporting a function that
returns an `McpToolset` from [`@platform/mcp-toolkit`](../toolkit). The toolset builds a client from
the project's contract, so a contract change that breaks a tool fails the build, and
`procedureResult` (oRPC) or `toolResult` (ts-rest) turns API errors into `isError` results the model
can react to.

To add a project: create its `mcp` lib, add its toolset to
[toolsets.ts](src/modules/mcp/toolsets.ts), and add its service URL to the environment. Prefix tool
names with the project, write descriptions for a model that has never seen the app (units, ids,
effects), and set `annotations` (`readOnlyHint` on reads, `destructiveHint` on deletes).

Everyone the OIDC provider lets sign in gets every toolset, unless the toolset checks who's asking:
`register` gets the caller's `sub`. The finance tools do, since they read one person's accounts:
`FINANCE_USERS` maps each `sub` to the finance user whose data they see, and anyone else doesn't
get the tools at all.

## Development

1. `nx setup environment` writes `.env.local` (see [.env.example](.env.example)).
2. `nx serve mcp-service` (port 3012), with Redis and the apps it has tools for running.
3. `claude mcp add --transport http universe-local http://localhost:3012/mcp`, then `/mcp` in
   Claude Code to sign in. The OIDC client must allow `http://localhost:3012/oauth/callback`.
