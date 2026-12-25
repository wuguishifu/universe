# clipper-client

What clipper's apps share for calling [clipper-service](../service/README.md), with nothing that
needs a browser's DOM: the react-query hooks and their `queryOptions` factories (`libraryPageQuery`,
`shareQuery`, …), their keys (`clipperKeys`), the library's and originals' views, and the pure
helpers (`sharePath`, `formatDuration`, …). [clipper-ui](../ui/README.md) builds clipper-web's and
clipper-desktop's views on it and exports all of it again; [clipper-mobile](../mobile/README.md)
uses it directly.

An app wraps its screens in a `QueryClientProvider` (`createClipperQueryClient`) and a
`ClipperServiceProvider`, with a ts-rest client for `clipperRootRouter` as the signed-in user.

`@projects/clipper-client/format` has the pure helpers on their own, for code that can't load React.

## Commands

- `nx test clipper-client`, `nx typecheck clipper-client`, `nx lint clipper-client`.
