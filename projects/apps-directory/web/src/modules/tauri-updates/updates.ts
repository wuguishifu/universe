// Imports nothing, so its spec can run it on Node's type stripping.

/**
 * The repo every Tauri app in the monorepo is released from (see
 * .github/workflows/build-tauri-apps.yml).
 */
const RELEASES_REPO = 'wuguishifu/universe';

/** The repos of apps that are released from their own, by identifier. */
const OTHER_RELEASES_REPOS = new Map([
  ['dev.wuguishifu.mic-router', 'wuguishifu/windows-mic-router'],
]);

/** The GitHub repo an app's releases are in. */
export function releasesRepo(identifier: string): string {
  return OTHER_RELEASES_REPOS.get(identifier) ?? RELEASES_REPO;
}

/**
 * A Tauri app's update manifest is a release asset named after its identifier, e.g.
 * `dev.wuguishifu.clipper.update.json`, so the monorepo's apps are told apart without a list of
 * them here.
 */
export function manifestAssetName(identifier: string): string {
  return `${identifier}.update.json`;
}

/** Tauri app identifiers are reverse domain names, e.g. `dev.wuguishifu.clipper`. */
export function isIdentifier(value: string): boolean {
  return /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(value);
}

/** Tauri's `{{target}}` and `{{arch}}`, e.g. `windows` and `x86_64`. */
export function isPlatformPart(value: string): boolean {
  return /^[a-z0-9_]+$/.test(value);
}

/** `stable` is only the releases made by hand; `prerelease` adds every merge's release. */
export type Channel = 'stable' | 'prerelease';

/** A `channel` search param, which defaults to stable; null for anything else. */
export function parseChannel(value: string | null): Channel | null {
  if (value === null || value === 'stable') return 'stable';
  if (value === 'prerelease') return 'prerelease';
  return null;
}

/** The fields read from GitHub's release objects. */
export type GithubRelease = {
  tag_name: string;
  draft: boolean;
  prerelease: boolean;
  assets: { name: string; browser_download_url: string }[];
};

/** The release an app should update to, and where its manifest is. */
export type LatestRelease = {
  tag: string;
  version: Version;
  manifestUrl: string;
};

export type Version = [major: number, minor: number, patch: number];

/**
 * `X.Y.Z` as numbers, or null for anything else. A tag's version is what follows its last `-v`
 * (`<releaseName>-vX.Y.Z`), or its `v` in a repo with one app (`vX.Y.Z`), so pass it a tag or a
 * bare version.
 */
export function parseVersion(value: string): Version | null {
  const match = /(?:^v?|-v)(\d+)\.(\d+)\.(\d+)$/.exec(value);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareVersions(a: Version, b: Version): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export function formatVersion(version: Version): string {
  return version.join('.');
}

/**
 * The highest-versioned published release with the app's manifest on the channel, or null if
 * there's none among these.
 */
export function pickLatest(
  releases: GithubRelease[],
  identifier: string,
  channel: Channel,
): LatestRelease | null {
  const assetName = manifestAssetName(identifier);
  let latest: LatestRelease | null = null;
  for (const release of releases) {
    if (release.draft) continue;
    if (release.prerelease && channel !== 'prerelease') continue;
    const asset = release.assets.find((a) => a.name === assetName);
    const version = parseVersion(release.tag_name);
    if (!asset || !version) continue;
    if (!latest || compareVersions(version, latest.version) > 0) {
      latest = {
        tag: release.tag_name,
        version,
        manifestUrl: asset.browser_download_url,
      };
    }
  }
  return latest;
}

/**
 * Tauri's static update manifest, which the release workflow uploads with each release:
 * `platforms` is keyed `<target>-<arch>`, e.g. `windows-x86_64`.
 */
export type StaticManifest = {
  version: string;
  notes?: string;
  pub_date?: string;
  platforms: Record<string, { signature: string; url: string }>;
};

/** What Tauri's updater reads from a dynamic endpoint when there's an update. */
export type UpdateResponse = {
  version: string;
  notes?: string;
  pub_date?: string;
  url: string;
  signature: string;
};

/**
 * The update for one platform from a release's manifest, or null when the release has no build
 * for it.
 */
export function toUpdateResponse(
  manifest: StaticManifest,
  target: string,
  arch: string,
): UpdateResponse | null {
  const platform = manifest.platforms[`${target}-${arch}`];
  if (!platform) return null;
  return {
    version: manifest.version,
    ...(manifest.notes ? { notes: manifest.notes } : {}),
    ...(manifest.pub_date ? { pub_date: manifest.pub_date } : {}),
    url: platform.url,
    signature: platform.signature,
  };
}
