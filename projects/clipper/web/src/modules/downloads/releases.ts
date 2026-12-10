// Imports nothing, so its spec can run it on Node's type stripping.

/** The GitHub repo clipper-desktop is released from (see .github/workflows/build-tauri-apps.yml). */
export const RELEASES_REPO = 'wuguishifu/universe';

/** clipper-desktop's releases are tagged `clipper-desktop-vX.Y.Z` (its tauri-app-config.json). */
export const TAG_PREFIX = 'clipper-desktop-v';

/** All of clipper-desktop's releases on GitHub, for when they can't be listed here. */
export const RELEASES_PAGE_URL = `https://github.com/${RELEASES_REPO}/releases?q=${TAG_PREFIX}&expanded=true`;

/**
 * The downloads page's search param that lists prereleases too: `?prereleases=1`. Every merge
 * releases a prerelease; only releases made by hand are stable.
 */
export const PRERELEASES_PARAM = 'prereleases';

/** Whether a value of {@link PRERELEASES_PARAM} asks for prereleases. */
export function wantsPrereleases(
  value: string | string[] | undefined,
): boolean {
  return (Array.isArray(value) ? value[0] : value) === '1';
}

/** The fields read from GitHub's release objects. */
export type GithubRelease = {
  tag_name: string;
  html_url: string;
  published_at: string | null;
  draft: boolean;
  prerelease: boolean;
  assets: { name: string; size: number; browser_download_url: string }[];
};

export type ReleaseAsset = {
  name: string;
  /** What the file is, e.g. "Windows installer". */
  label: string;
  size: number;
  url: string;
};

export type ClipperRelease = {
  version: string;
  publishedAt: string | null;
  url: string;
  /** A merge's automatic build rather than a stable release. */
  prerelease: boolean;
  assets: ReleaseAsset[];
};

/**
 * clipper-desktop's published releases, newest version first, with its prereleases only when
 * asked for. Every app in the repo releases with --latest=false, so GitHub's own "latest" means
 * nothing here: the first one is the latest.
 */
export function toClipperReleases(
  releases: GithubRelease[],
  includePrereleases: boolean,
): ClipperRelease[] {
  return releases
    .flatMap((release) => {
      const version = clipperVersion(release.tag_name);
      if (!version || !isListedClipperRelease(release, includePrereleases))
        return [];
      return [{ release, version, parts: versionParts(version) }];
    })
    .sort((a, b) => compareParts(b.parts, a.parts))
    .map(({ release, version }) => ({
      version,
      publishedAt: release.published_at,
      url: release.html_url,
      prerelease: release.prerelease,
      // An update manifest (`<identifier>.update.json`) is for the app's updater, not to download.
      assets: release.assets.filter(isInstaller).map((asset) => ({
        name: asset.name,
        label: assetLabel(asset.name),
        size: asset.size,
        url: asset.browser_download_url,
      })),
    }));
}

/**
 * Whether the downloads page lists this release: clipper-desktop's, not a draft, and stable unless
 * prereleases are included.
 */
export function isListedClipperRelease(
  release: GithubRelease,
  includePrereleases: boolean,
): boolean {
  return (
    clipperVersion(release.tag_name) !== null &&
    !release.draft &&
    (includePrereleases || !release.prerelease)
  );
}

/** `X.Y.Z` from a clipper-desktop tag, or null for another app's tag. */
export function clipperVersion(tag: string): string | null {
  if (!tag.startsWith(TAG_PREFIX)) return null;
  const version = tag.slice(TAG_PREFIX.length);
  return /^\d+\.\d+\.\d+$/.test(version) ? version : null;
}

function versionParts(version: string): number[] {
  return version.split('.').map(Number);
}

function compareParts(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function isInstaller(asset: { name: string }): boolean {
  return !asset.name.toLowerCase().endsWith('.json');
}

/** The kinds of installer Tauri bundles, by extension. */
const ASSET_LABELS: [extension: string, label: string][] = [
  ['-setup.exe', 'Windows installer'],
  ['.exe', 'Windows'],
  ['.msi', 'Windows installer (MSI)'],
  ['.dmg', 'macOS'],
  ['.appimage', 'Linux (AppImage)'],
  ['.deb', 'Linux (Debian/Ubuntu)'],
  ['.rpm', 'Linux (Fedora/RHEL)'],
];

export function assetLabel(name: string): string {
  const lower = name.toLowerCase();
  return (
    ASSET_LABELS.find(([extension]) => lower.endsWith(extension))?.[1] ?? name
  );
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  const rounded = (size: number) => size.toFixed(size < 10 ? 1 : 0);
  let size = bytes / 1024;
  let unit = 0;
  // Compared after rounding, so 1023.5 KB moves up to "1.0 MB" rather than showing "1024 KB".
  while (Number(rounded(size)) >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit++;
  }
  return `${rounded(size)} ${units[unit]}`;
}
