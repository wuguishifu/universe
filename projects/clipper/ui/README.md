# clipper-ui

The clipper views that [clipper-web](../web/README.md) and [clipper-desktop](../desktop/README.md)
share: the library (a page of the user's cuts, with a search, game, category and order pickers, and
a filter for the AI's new ones), another user's public clips (the same, of their public cuts only,
without what's new), a cut's page (its video and, for its owner, renaming, public or private, its
share link, deleting it, keeping it while it's new, and opening or deleting the original it was cut from), the user's originals (their uploaded recordings, to
download, auto detect or delete), the editor, which makes one cut of an original by hand (with
auto detect's suggested moments marked on its timeline, to pick from), and the user's
settings (finding clips with AI, what new cuts start as). The views
load from [clipper-service](../service/README.md) themselves, with react-query, so an app only says
how to reach the service and how it routes.

## Using it

An app wraps the views in three providers (and an app that records, a fourth):

```tsx
<QueryClientProvider client={createClipperQueryClient()}>
  <ClipperUiProvider value={{ Link, useNavigate, useSearchParams, routes, signInHref }}>
    <ClipperServiceProvider client={clipperClient}>
      <Library />
      <UserClips userId={userId} />
      <Clip cutId={cutId} notFound={<NotFound />} />
      <Originals />
      <OriginalEditor clipId={clipId} />
      <ClipperSettingsView />
    </ClipperServiceProvider>
  </ClipperUiProvider>
</QueryClientProvider>
```

- [`ClipperUiProvider`](src/lib/providers/clipper-ui-provider.tsx): the app's link, navigate and
  query string, its routes for the library, a cut, the originals, an original's editor and
  (optional, for `UserClips`) another user's public clips, where
  to sign in, `shareOrigin`, the clipper-web origin share links point at (leave it out on
  clipper-web; null hides Copy link), and `openExternal`, which opens a download of an original
  (left out, the page goes to it).
- [`ClipperServiceProvider`](src/lib/providers/clipper-service-provider.tsx): an oRPC client for
  `clipperRootRouter`, as the signed-in user.
- [`ClipperLocalProvider`](src/lib/providers/clipper-local-provider.tsx) (optional): the
  recordings an app keeps on the user's device. With it, Originals lists them first, each marked as
  on this device (and the uploaded ones as uploaded), with Upload and Delete, and still lists them
  when the service can't be reached, the device is offline, or nobody's signed in.
  `LocalOriginalEditor` opens one in the editor, played from the device, which cuts it on the
  device. The library lists the cuts on the device the same way, and `LocalClip` is one's page
  (no share link: Share is greyed out, with Show in folder, Delete, and opening or deleting the
  recording it was cut from). clipper-web leaves it out,
  and shows only what's uploaded.
- The query hooks and their `queryOptions` factories (`libraryPageQuery`, `shareQuery`, …) take
  that client, so a server can prefetch with its own and hydrate. `clipperKeys` names their keys,
  for an app to invalidate when it learns something changed.

`@projects/clipper-ui/format` has the pure helpers (`sharePath`, `formatDuration`, …) on their own,
for code that can't load React.

An app's CSS needs `@source` for this lib's `src/`, so Tailwind sees its classes.

## Commands

- `nx test clipper-ui`, `nx typecheck clipper-ui`, `nx lint clipper-ui`.
