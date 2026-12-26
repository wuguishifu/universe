# sapphire-mobile

An Expo app for reaching services on a Tailscale tailnet without running the Tailscale VPN on the
phone. It embeds its own Tailscale node (`tsnet`, from [`sapphire-proxy`](../proxy)) and routes
every WebView through it, so MagicDNS names and `100.x` IPs load as if the phone were on the
tailnet. It also has an SSH client, a read-only password vault with AutoFill, and push
notifications.

**Status: rough POC.**

## How it fits together

```plaintext
WebView ──(proxy override)──▶ 127.0.0.1:<port> HTTP proxy ──┬─ tailnet host? ─▶ tsnet ─▶ tailnet
                                                            └─ otherwise ────▶ regular network
```

- [`sapphire-proxy`](../proxy) is the Go proxy plus the Expo module wrapping its gomobile bindings.
  `start()` brings up the node, starts the proxy, and points WebViews at it:
  - iOS 17+: `WKWebsiteDataStore.default().proxyConfigurations` (HTTP CONNECT).
    `react-native-webview` uses the default data store unless `incognito`.
  - Android: `androidx.webkit.ProxyController.setProxyOverride`, process-wide.
- A tailnet host is a `100.64.0.0/10` or `fd7a:115c:a1e0::/48` IP, a name ending in `.ts.net`, or a
  bare name with no dots (a MagicDNS short name).
- Android 11+ won't let Go enumerate network interfaces, so Kotlin passes them in from
  `java.net.NetworkInterface` first (`SetInterfaces`).
- Node state lives under `tailscale/` in Application Support (iOS) / `filesDir` (Android), so login
  persists. The node's hostname is `sapphire-mobile`.

## Running it

Needs Go, Xcode, and the Android SDK + NDK. The bindings are gitignored; `prebuild` / `run-*` build
them first.

```sh
pnpm nx run sapphire-proxy:build   # gomobile bind → ../proxy/{ios/Frameworks,android/libs}
pnpm nx run sapphire-mobile:run-ios
pnpm nx run sapphire-mobile:run-android
```

Environment comes from `nx setup environment` (see [`.env.example`](./.env.example)). The home
screen lists the services in the Convex `dashboardItems` table.

On first launch, open **Tailnet**, tap **Log in to Tailscale** and approve the node.

## SSH

**SSH** on the home screen lists saved machines and the tailnet's peers. Log in with a password or
an SSH key from the vault; the login is saved behind Face ID. See [`sapphire-ssh`](../ssh) for how
credentials and host keys are handled.

The terminal is xterm.js in a WebView (`src/modules/ssh`). `babel/inline-raw.js` inlines its JS and
CSS at bundle time (`import js from '…?raw'`), so nothing loads from a CDN. Tap for the keyboard,
drag to scroll back; in full-screen apps (vim, less) a drag sends arrow keys. The key bar adds:

- **esc**, **tab**
- **ctrl** / **alt**: sticky. Tap to apply to the next key; long-press to lock. While one is armed,
  a strip of common chords appears (^C ^D ^Z ^R ^L ^A ^E ^U ^W ^K ^B, M-b M-f M-d M-.).
- **← ↓ ↑ →**: repeat while held, and honor the app's cursor key mode.
- **⋯**: paste, hide keyboard, home/end/pgup/pgdn/del, and symbols buried on the iOS keyboard.

## Notifications

The app receives push notifications from `notifications-service`. On launch and on returning to
the foreground it registers its Expo push token in Convex (`notificationDevices`), where the service
reads it; the app never talks to the service directly.

```plaintext
any app ──NotificationsClient──▶ Redis queue ─┐
                               (or HTTP) ─────┴─▶ notifications-service ──▶ Expo push ──▶ this app
                                                         │
                                                         └── reads/prunes devices in Convex ◀── this app registers
```

- Channels are defined in `@platform/notifications-contracts/channels` and read from Convex
  (`notifications.channels.list`), so new channels need no app rebuild. Channels are opt-out.
- A notification's `url` opens on tap: a path starting with `/` is an in-app route, anything else
  opens externally.
- On Android, each channel is mirrored as an Android notification channel
  (`src/modules/notifications/android-channels.ts`).

`EXPO_PUBLIC_NOTIFICATIONS_DEVICE_SECRET` must match `NOTIFICATIONS_DEVICE_SECRET` on the Convex
deployment. It's inlined into the bundle, so it only allows registering a device and changing its
own muted channels. Getting a push token needs an EAS project ID in `app.json`
(`extra.eas.projectId`) and push credentials for the app's bundle ID. Push doesn't work in a
simulator; [`tools/scripts/notifications`](../../../tools/scripts/notifications) sends a test one.

## Vault

**Vault** is a read-only Vaultwarden client, plus an iOS AutoFill extension. The crypto, storage and
API client are in [`sapphire-vault`](../vault).

```plaintext
app (foreground) ──TailnetProxy URLSession──▶ tsnet ─▶ /api/sync ─▶ encrypted cache (App Group)
AutoFill extension ── Face ID ─▶ user key (shared Keychain) ─▶ decrypts the cache   (no network)
```

- Log in once with the master password; after that Face ID unlocks it.
- The app syncs when the tailnet comes up and on every foreground. The extension only reads the last
  synced copy.
- Copying or revealing a password asks for Face ID again. The list locks 5 minutes after the app
  goes to the background.

The extension is the `autofill` target in [`targets/autofill`](./targets/autofill), added at
prebuild by `@bacons/apple-targets`, and links `SapphireVaultCore` through `pods.rb`. The app and
extension share an App Group and a Keychain group; the refresh token sits in the app's own Keychain
group, which the extension can't read.

## Building

A merge to main that affects the app releases it from
[`build-mobile-apps`](../../../.github/workflows/build-mobile-apps.yml), with
[wuguishifu/local-builds](https://github.com/wuguishifu/local-builds) and the settings in
[`local-build.json`](./local-build.json). It ships an OTA update from a Linux runner when a
`production-internal` build with the same native fingerprint exists. Otherwise it builds iOS with
`eas build --local` on one of GitHub's macOS runners and uploads it to EAS for an install link. It
reports each build, update and failure to devices through sapphire-web's `POST /api/notifications`,
which needs sapphire-web's `API_TOKEN` as the `SAPPHIRE_WEB_API_TOKEN` secret in GitHub.

```sh
# a dev client (serve it with pnpm nx start sapphire-mobile)
pnpm nx build sapphire-mobile -- --profile development --platform ios --local
```

A build packs only what git tracks, so the proxy bindings and `@platform/convex-contracts` (whose
`dist/` is gitignored) are built by hooks in `package.json`:

- `eas-build-pre-install` runs `../proxy/build.sh`. It must run before `pod install`, or the build
  fails with `no such module 'Sapphireproxy'`. `build.sh` downloads the Go version in `go.mod` when
  it runs in a build (`EAS_BUILD` is set) on a machine without Go.
- `eas-build-post-install` builds `convex-contracts`. Any other buildable lib the app imports needs
  adding there too. The release workflow also runs it before publishing an update, whose bundle is
  made from its own checkout.

`eas.json`'s `base` profile pins the image, Node and pnpm for builds on EAS, such as the dev client;
pnpm must match the root `packageManager`. Releases build with the runner's Node and pnpm, and the
Xcode in `local-build.json`. Builds don't read `.env.local`: each profile names an EAS environment,
where the `EXPO_PUBLIC_*` variables are set.

## Known gaps

- CI builds are iOS only.
- iOS suspends the node in the background; it reconnects on foreground in a second or two.
- No tabs or URL bar in the browser screen.
- The vault is read-only and handles personal logins only.
