# `@projects/memories-client`

memories' own client code, beside the photos library's
([`@libs/photos-library-client`](../../../libs/photos-library/client/README.md)), for
[memories-web](../web/README.md) and [memories-mobile](../mobile/README.md): who an album is shared
with, changing its items, and the user's own library and threads. It doesn't use the DOM.

## How it works

- **`MemoriesServiceContext`** holds memories-service's client with memories' router (from
  `useServiceClient`), which each app provides beside the library's service.
- **Members:** `useAlbumMembers`, `useAddMember` and `useRemoveMember` call the members routes
  ([`members.router.ts`](../contracts/src/lib/routers/members.router.ts)). `describeSharing` turns
  the members and the people who can use memories (Convex's `memories.people.list`) into what a share
  screen shows: whether the viewer owns the album, each member's name and what the viewer can do to
  them, and who can still be added. `describeMemberError` words the routes' errors.
- **Library:** `useLibraryItems` and `useLibraryItem` read what the user uploaded, and `byMonth` groups
  it (and threads). Their keys are under `albumKeys.library()`, which the library's live events refresh.
- **Threads:** queries and mutations for the [threads routes](../contracts/src/lib/routers/threads.router.ts)
  (`threads.ts`), under the same keys, and what a screen needs to show, make and arrange one
  (`thread-items.ts`): `describeThreadItems` for what can go in, `guessThreadRoles` for which look like
  screenshots, and `moveThreadItem` and `switchThreadRole`.
- **Uploading into a thread:** files go up with no album and a `threadUploadPurpose`. `useThreadUploads`
  follows them and adds them to the thread as they become items, in the order they were picked. It has
  to stay mounted as long as the upload queue.
- **Adding and removing items:** `useAddItems` adds a batch to an album, and `useRemoveItems` takes one
  out without deleting it. `describeAddition`, `describeNotAdded` and `describeRemoval` say what that
  would do, or did, by who may: whoever uploaded an item, and for removing, the album's owner too.
- **Deleting an album:** `useDeleteAlbum` deletes one and leaves its items, which `describeAlbumDeletion`
  says to confirm it. Only its owner can.
- **Deleting items:** `useDeleteItems` deletes a batch from an album or the library, and `describeDeletion` says
  what that would do to confirm it: it deletes them from every album, and only whoever added one can,
  so it leaves what someone else did.
- **Moving items:** `useMoveItems` moves a batch to another album, by the same rule (`describeMove`).
  A file the other album already has stays where it is, and `describeStayed` says so.

## Commands

- Typecheck: `pnpm nx typecheck memories-client`
- Lint: `pnpm nx lint memories-client`
- Test: `pnpm nx test memories-client`
