# memories-web

The memories photo library's site: a family photo library with shared albums. Its pages are
[`@libs/photos-library-web`](../../../libs/photos-library/web/README.md)'s, on
[memories-service](../service/README.md), which the browser calls directly with the signed-in
user's Convex token. Everything needs a `memories` grant.

## How it works

- **Albums** are at `/albums`: someone sees the albums they made or were added to. The pages are
  the library's (album list, grid, viewer, uploads), styled with shadcn's neutral palette, light or
  dark with the system setting.
- **Deleting an album** is its owner's, from its header. Nothing in it is deleted: each item stays in its
  uploader's library, and in any other albums.
- **Sharing** is memories' own: **Share** in an album's header lists who it's shared with. Its owner
  adds anyone with a `memories` grant (Convex's `memories.people.list`, since members are kept by
  user ID) and removes them; a member can leave. Its queries and rules are
  [`@projects/memories-client`](../client/README.md)'s, which the phone app shares.
- **Library** is at `/library`, where the app opens: everything the signed-in user uploaded, newest first, by month, or
  only what's in no album (`?unfiled=1`). Only they see it. Uploading there puts files in no album,
  and an item opened there links to the albums it's in. It all
  scrolls in one grid, with a date bar to jump by. It's memories' own page, made of the photos
  library's `Timeline`, viewer and upload queue, as the album pages are; every section shares a layout, so uploads keep going
  from one to another. Its buttons are beside the title, and stay at the top as the grid scrolls: **Select**, and a menu to add photos
  or change what's shown.
- **Favorites:** a heart in the viewer, and **Favorite** for what's selected, mark items the signed-in user
  uploaded. Their squares have a heart in every grid, albums' too, which only that user sees. `/favorites` is the library with only them in it.
- **Collections** are named parts of an album. An album is newest first, with each one a square where its
  latest photo goes; **Everything** (`?all=1`) shows every item by itself instead. **Group** puts what's selected
  in one: a new one, by its name, or one the album has. A collection has a page of its own, at
  `/collections/<id>`, where files can be uploaded straight into it, and `/collections` lists them all,
  newest first. Any of the album's members can change them, and deleting one leaves its items in the
  album. The album pages are memories' own, made of the photos library's parts.
- **Selecting:** **Select**, in an album's header or at the top of the library and favorites, or the circle on an item that's hovered, lets items be selected,
  however many there are (shift-click for a range, or a month's checkbox for all of it), and added to an album (one of theirs, or a **New album**) or deleted from every
  album they're in; in an album, also grouped, moved to another, or removed from it without being deleted.
  Someone can only do that to the items they uploaded, except that an album's owner can remove anyone's
  from it.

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
