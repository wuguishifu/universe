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
  uploader's library, and in any other albums and threads.
- **Sharing** is memories' own: **Share** in an album's header lists who it's shared with. Its owner
  adds anyone with a `memories` grant (Convex's `memories.people.list`, since members are kept by
  user ID) and removes them; a member can leave. Its queries and rules are
  [`@projects/memories-client`](../client/README.md)'s, which the phone app shares.
- **Library** is at `/library`, where the app opens: everything the signed-in user uploaded, newest first, by month, or
  only what's in no album or thread (`?unfiled=1`). Only they see it. Uploading there puts files in no album,
  and an item opened there links to the albums and threads it's in. It's memories' own page, made of the photos
  library's grid, viewer and upload queue; all the sections share a layout, so uploads keep going
  from one to another.
- **Threads** are at `/threads`: chats kept as screenshots, for the signed-in user alone, newest first by
  month. A thread's page stacks its screenshots to read like the chat, with the photos and videos
  around it beside them (its context). **Arrange** puts them in order, switches them between the two,
  and takes them out, all at once when it's saved. Files uploaded there go to the library, and
  `ThreadUploads`, beside the upload queue, adds each to the thread once it's an item.
- **Add to thread**, for items selected in the library or an album, lists the user's threads. Picking
  one asks whether they're screenshots or context; **New thread** makes one of them, guessing which are
  which for the user to correct. They go in oldest first, and stay in their albums.
- **Selecting:** **Select** in an album's header or the library's lets items be selected, across pages
  (shift-click for a range), and added to an album (one of theirs, or a **New album**) or deleted from every
  album they're in; in an album, also moved to another, or removed from it without being deleted.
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
