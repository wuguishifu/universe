# `@projects/memories-contracts`

memories-service's API: the photos library's routes
([`@libs/photos-library-contracts`](../../../libs/photos-library/contracts/README.md)), mounted
under `/api`, with deleting an album (`albums.delete`), the album members routes (`albums.members`, `albums.addMember`,
`albums.removeMember`), the ones that change an album's items (`albums.addItems`,
`albums.deleteItems`, `albums.removeItems`, `albums.moveItems`) and the caller's own `library`
and `threads`.

## Commands

- Typecheck: `pnpm nx typecheck memories-contracts`
- Lint: `pnpm nx lint memories-contracts`
