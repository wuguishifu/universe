# `@projects/memories-contracts`

memories-service's API: the photos library's routes
([`@libs/photos-library-contracts`](../../../libs/photos-library/contracts/README.md)), mounted
under `/api`, with deleting an album (`albums.delete`), the album members routes (`albums.members`, `albums.addMember`,
`albums.removeMember`), the ones that change an album's items (`albums.addItems`,
`albums.deleteItems`, `albums.removeItems`, `albums.moveItems`), an album's named parts (`collections`, `albums.entries`, `albums.entryMonths`, `albums.entryIds`, `albums.entryItem`)
and the caller's own `library`.

## Commands

- Typecheck: `pnpm nx typecheck memories-contracts`
- Lint: `pnpm nx lint memories-contracts`
