# memories-web

The memories photo library's site: a family photo library with shared albums. Its pages are
[`@libs/photos-library-web`](../../../libs/photos-library/web/README.md)'s, on
[memories-service](../service/README.md), which the browser calls directly with the signed-in
user's Convex token. Everything needs a `memories` grant.

## How it works

- **Albums** are at `/albums`: someone sees the albums they made or were added to. The pages are
  the library's (album list, grid, viewer, uploads), styled with shadcn's neutral palette, light or
  dark with the system setting.
- **Sharing** is memories' own: **Share** in an album's header lists who it's shared with. Its owner
  adds anyone with a `memories` grant (Convex's `memories.people.list`, since members are kept by
  user ID) and removes them; a member can leave. Its queries and rules are
  [`@projects/memories-client`](../client/README.md)'s, which the phone app shares.
- **Selecting:** **Select** in an album's header lets items be selected, across pages (shift-click
  for a range), and moved to another album or deleted, which takes them out of this one for everyone
  in it. The album's owner can do that to any item, and a member only to those they uploaded.

## Environment

From `environment-config.json` (`nx setup environment`):

| Variable                           |                                                                                        |
| ---------------------------------- | -------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_CONVEX_URL`           | Convex, for sign-in and the people list                                                |
| `NEXT_PUBLIC_MEMORIES_SERVICE_URL` | memories-service's base URL; its `MEMORIES_WEB_ORIGINS` has to list this site's origin |

## Commands

- Serve (port 4207): `pnpm nx serve memories-web`
- Build: `pnpm nx build memories-web`
- Typecheck: `pnpm nx typecheck memories-web`
- Lint: `pnpm nx lint memories-web`
