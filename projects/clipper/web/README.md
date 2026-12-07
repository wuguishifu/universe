# clipper-web

Where people watch the clips [clipper-service](../service/README.md) cuts from their recordings,
and share them. Each cut has a share page whose link plays inline in Discord.

- **Library** (`/`): the signed-in user's current cuts, 48 to a page (`?page=N`), newest
  recording first or oldest (`?sort=oldest`), of one game (`?game=`) and/or category
  (`?category=`) or all of them. Convex counts them and finds a page's ends with aggregates, one
  per filter ([libraryIndex.ts](../../../platform/convex/app/convex/clipper/libraryIndex.ts)), so
  any page is as quick as the first. Needs a `clipper` grant (shared invite-only Convex Auth from
  [@libs/web-auth](../../../libs/web/auth/README.md); see [proxy.ts](src/proxy.ts)).
- **Share page** (`/clips/<cutId>`): public. A public cut shows to anyone with the link; a private
  one only to its owner, and to everyone else it looks like a cut that doesn't exist ("This clip is
  private"). The owner can rename it, make it public or private, and copy its link. Copying never
  changes who can see it.
- **Link previews** read the page's Open Graph tags ([metadata.ts](src/modules/share/metadata.ts)).
  The video is the cut's small 720p embed copy (or the cut itself for a cut without one), served
  by [media-embed-service](../../../platform/media/embed-service/README.md) at
  `$MEDIA_BASE_URL/embeds/clipper/<cutId>.mp4`, which streams it rather than redirecting: Discord's
  video proxy loops on redirects. The thumbnail is the page's own stable link,
  `/clips/<cutId>/thumbnail.jpg`, which redirects to a URL Convex signs
  ([load.ts](src/modules/share/load.ts)). Both URLs stay the same, so a preview cached for days still
  plays. `/clips/<cutId>/embed.mp4` redirects to the embed the same way; previews use it when
  `MEDIA_BASE_URL` isn't set. A private cut's preview is `/private-clip.png`.
- **`?v=`** on a copied link is the cut's visibility version: it changes whenever the cut goes
  public or private, so the link is new to Discord and it doesn't show a stale preview. The page
  ignores it.

```plaintext
Discord ─► /clips/<id>                 og:video = $MEDIA_BASE_URL/embeds/clipper/<id>.mp4
                                      og:image = /clips/<id>/thumbnail.jpg
       ─► /embeds/clipper/<id>.mp4  ─► media-embed-service ─► streams the embed from S3
                                       (404 unless public)
       ─► /clips/<id>/thumbnail.jpg ─► api.clipper.share.media (convex) ─► 302 to a signed S3 URL
                                       (cached until the signing window ends; 404 unless public)
```

What anyone can see is decided in Convex: [share.ts](../../../platform/convex/app/convex/clipper/share.ts)
for share pages, [library.ts](../../../platform/convex/app/convex/clipper/library.ts) for the
owner's library and changes.

## Environment

- This app: `NEXT_PUBLIC_CONVEX_URL` and `MEDIA_BASE_URL` (see [.env.example](.env.example)).
- The Convex deployment signs media with `CLIPPER_S3_PUBLIC_ENDPOINT`, `CLIPPER_S3_REGION`,
  `CLIPPER_S3_ACCESS_KEY_ID` and `CLIPPER_S3_SECRET_ACCESS_KEY`. The key only needs to read the
  bucket cuts are in: anything it can read, anyone can be handed a URL for.

## Commands

- `nx serve clipper-web` (port 4206), with `nx setup environment` first.
- `nx test clipper-web`, `nx typecheck clipper-web`, `nx lint clipper-web`.
