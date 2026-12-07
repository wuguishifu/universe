# clipper-web

Where people watch the clips [clipper-service](../service/README.md) cuts from their recordings,
and share them. Each cut has a share page whose link plays inline in Discord.

- **Library** (`/`): the signed-in user's current cuts, newest recording first, loading more as you
  scroll. Needs a `clipper` grant (shared invite-only Convex Auth from
  [@libs/web-auth](../../../libs/web/auth/README.md); see [proxy.ts](src/proxy.ts)).
- **Share page** (`/clips/<cutId>`): public. A public cut shows to anyone with the link; a private
  one only to its owner, and to everyone else it looks like a cut that doesn't exist ("This clip is
  private"). The owner can rename it, make it public or private, and copy its link. Copying never
  changes who can see it.
- **Link previews** read the page's Open Graph tags ([metadata.ts](src/modules/share/metadata.ts)).
  Media go through the page's own stable links, `/clips/<cutId>/embed.mp4` and `thumbnail.jpg`,
  which redirect to URLs Convex signs ([load.ts](src/modules/share/load.ts)). `embed.mp4` is the
  cut's small 720p embed copy, or the cut itself for a cut without one. A preview cached for
  days still plays, since each fetch gets a fresh URL. A private cut's preview is
  `/private-clip.png`.
- **`?v=`** on a copied link is the cut's visibility version: it changes whenever the cut goes
  public or private, so the link is new to Discord and it doesn't show a stale preview. The page
  ignores it.

```plaintext
Discord ─► /clips/<id>            og:video  = /clips/<id>/embed.mp4
                                  og:image  = /clips/<id>/thumbnail.jpg
       ─► /clips/<id>/embed.mp4 ─► api.clipper.share.media (convex) ─► 302 to a signed S3 URL
                                   (cached until the signing window ends; 404 unless public)
```

What anyone can see is decided in Convex: [share.ts](../../../platform/convex/app/convex/clipper/share.ts)
for share pages, [library.ts](../../../platform/convex/app/convex/clipper/library.ts) for the
owner's library and changes.

## Environment

- This app: `NEXT_PUBLIC_CONVEX_URL` (see [.env.example](.env.example)).
- The Convex deployment signs media with `CLIPPER_S3_PUBLIC_ENDPOINT`, `CLIPPER_S3_REGION`,
  `CLIPPER_S3_ACCESS_KEY_ID` and `CLIPPER_S3_SECRET_ACCESS_KEY`. The key only needs to read the
  bucket cuts are in: anything it can read, anyone can be handed a URL for.

## Commands

- `nx serve clipper-web` (port 4206), with `nx setup environment` first.
- `nx test clipper-web`, `nx typecheck clipper-web`, `nx lint clipper-web`.
