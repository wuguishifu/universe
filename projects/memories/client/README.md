# `@projects/memories-client`

memories' own client code, beside the photos library's
([`@libs/photos-library-client`](../../../libs/photos-library/client/README.md)), for
[memories-web](../web/README.md) and [memories-mobile](../mobile/README.md): who an album is shared
with. It doesn't use the DOM.

## How it works

- **`MemoriesServiceContext`** holds memories-service's client with memories' router (from
  `useServiceClient`), which each app provides beside the library's service.
- **Members:** `useAlbumMembers`, `useAddMember` and `useRemoveMember` call the members routes
  ([`members.router.ts`](../contracts/src/lib/routers/members.router.ts)). `describeSharing` turns
  the members and the people who can use memories (Convex's `memories.people.list`) into what a share
  screen shows: whether the viewer owns the album, each member's name and what the viewer can do to
  them, and who can still be added. `describeMemberError` words the routes' errors.

## Commands

- Typecheck: `pnpm nx typecheck memories-client`
- Lint: `pnpm nx lint memories-client`
- Test: `pnpm nx test memories-client`
