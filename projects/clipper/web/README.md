# clipper-web

Where people watch the clips [clipper-service](../service/README.md) cuts from their recordings,
and share them. Each cut has a share page whose link plays inline in Discord.

- **Library** (`/`): the signed-in user's current cuts, 48 to a page (`?page=N`), newest
  recording first or oldest (`?sort=oldest`), of one game (`?game=`) and/or category
  (`?category=`) or all of them. A search (`?q=`) shows the 50 that best match it instead, each
  with the line of its transcript where the words were said, which opens the cut there (`?t=`).
  Exact words (`?exact=1`) finds the search as typed, even inside a word, like find-in-page,
  and leaves out cuts that only match by meaning.
  Cards show cuts that aren't indexed for search yet. Needs a `clipper` grant (shared invite-only Convex Auth from
  [@libs/web-auth](../../../libs/web/auth/README.md); see [proxy.ts](src/proxy.ts)).
- **A user's clips** (`/users/<userId>/clips`): another user's public clips, with the library's
  pages, filters, order and search (the same query string), under their display name. Only public
  clips, even on your own. Nothing links here yet. Needs a `clipper` grant, like the library.
- **Originals** (`/originals`, linked from the header): the signed-in user's uploaded recordings,
  48 to a page, newest first, of one game (`?game=`) or all, to download, auto detect, delete, or
  open in the editor (`/originals/<clipId>`), which makes one cut of it by hand, optionally from a
  moment auto detect suggested. The original is deleted once
  that cut is uploaded. Needs a `clipper` grant, like the library.
- **Settings** (`/settings`, in the account menu): finding clips with AI, indexing for search, and
  what new cuts start as, saved on clipper-service (clipper-ui's `ClipperSettingsView`, the same
  as clipper-desktop's Settings → Cloud). Needs a `clipper` grant.
- **Downloads** (`/downloads`, linked from the header): clipper-desktop's installers, listed from
  its GitHub releases (tags `clipper-desktop-vX.Y.Z`) with the newest version marked as the latest,
  and downloaded straight from GitHub ([load.ts](src/modules/downloads/load.ts)). The list is
  cached for 10 minutes, and clipper-desktop's release workflow expires it as soon as it publishes
  a release, through `POST /api/releases/revalidate`
  ([route.ts](src/app/api/releases/revalidate/route.ts)). Needs a `clipper` grant, like the library.
- **Desktop sign-in** (`/desktop-sign-in?challenge=…`): where clipper-desktop's **Sign in with
  web** opens. Its **Open in Clipper** makes a one-time code for the signed-in user and opens
  `clipper://sign-in?code=…`, which signs Clipper in
  ([desktopSignIn.ts](../../../platform/convex/app/convex/access/desktopSignIn.ts)). Needs a
  `clipper` grant.
- **Requesting access** (`/sign-in` and `/no-access`): someone without a `clipper` grant can ask
  for one, which an admin approves in admin-web.
- **Share page** (`/clips/<cutId>`): public. A public cut shows to anyone with the link; a private
  one only to its owner, and to everyone else it looks like a cut that doesn't exist ("This clip is
  private"). The owner can rename it, make it public or private, and copy its link. Copying never
  changes who can see it.
- **Link previews** read the page's Open Graph tags ([metadata.ts](src/modules/share/metadata.ts)).
  The video is the cut's small 720p embed copy (or the cut itself for a cut without one), served
  by [media-embed-service](../../../platform/media/embed-service/README.md) at
  `$MEDIA_BASE_URL/embeds/clipper/<cutId>.mp4`, which streams it rather than redirecting: Discord's
  video proxy loops on redirects. The thumbnail is the page's own stable link,
  `/clips/<cutId>/thumbnail.jpg`, which redirects to a URL clipper-service signs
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
       ─► /clips/<id>/thumbnail.jpg ─► clipper-service (media/thumbnail) ─► 302 to a signed S3 URL
                                       (cached until the signing window ends; 404 unless public)
```

The library, a user's clips and the share page are the shared views from [@projects/clipper-ui](../ui/README.md),
which load from [clipper-service](../service/README.md) with react-query. Each page loads its data
on the server first, as the signed-in user (with their Convex Auth token) or, on share pages, as
whoever's looking, signed in or not, and hands it to the browser to hydrate. After that the browser
loads through `/api/clipper/*` ([route.ts](src/app/api/clipper/[...path]/route.ts)), which adds the
user's token on the server so it never reaches the page, refuses anything but the service's `/api`
routes, and refuses changes from any other site. Moving between library views only changes the URL
(`history.pushState`). clipper-service decides what anyone can see.

## Environment

`NEXT_PUBLIC_CONVEX_URL` (sign-in), `CLIPPER_SERVICE_URL` (and `CF_ACCESS_CLIENT_*` if the service
is behind Cloudflare Access), `MEDIA_BASE_URL`, and optionally `GITHUB_TOKEN` and
`RELEASES_REVALIDATE_TOKEN` (for the downloads page): see [.env.example](.env.example).

## Commands

- `nx serve clipper-web` (port 4206), with `nx setup environment` first.
- `nx test clipper-web`, `nx typecheck clipper-web`, `nx lint clipper-web`.
