import 'server-only';

import { z } from 'zod';

import {
  type Channel,
  type GithubRelease,
  type LatestRelease,
  pickLatest,
  releasesRepo,
  type StaticManifest,
} from './updates';

const githubReleasesSchema = z.array(
  z.object({
    tag_name: z.string(),
    draft: z.boolean(),
    prerelease: z.boolean(),
    assets: z.array(
      z.object({ name: z.string(), browser_download_url: z.string() }),
    ),
  }),
) satisfies z.ZodType<GithubRelease[]>;

const manifestSchema = z.object({
  version: z.string(),
  notes: z.string().optional(),
  pub_date: z.string().optional(),
  platforms: z.record(
    z.string(),
    z.object({ signature: z.string(), url: z.string() }),
  ),
}) satisfies z.ZodType<StaticManifest>;

/** GitHub's largest page. */
const PAGE_SIZE = 100;

/**
 * Every app in the monorepo releases there, so one app's releases are spread through the list. This
 * bounds how far back it's searched.
 */
const MAX_PAGES = 10;

/**
 * GitHub is asked again at most this often (seconds), which keeps well inside its rate limit. A
 * new release shows up sooner: the release workflow expires {@link TAURI_RELEASES_CACHE_TAG}
 * through /api/tauri/revalidate.
 */
const REVALIDATE_SECONDS = 600;

/** The cache tag on every GitHub request made for updates. */
export const TAURI_RELEASES_CACHE_TAG = 'tauri-releases';

/**
 * The newest release of the app with this identifier on the channel, or null if it has none.
 * GitHub lists releases newest first and an app's versions only go up, so this stops at the first
 * page with one of its releases on it. Throws if GitHub can't be read.
 */
export async function loadLatestRelease(
  identifier: string,
  channel: Channel,
): Promise<LatestRelease | null> {
  const repo = releasesRepo(identifier);
  for (let page = 1; page <= MAX_PAGES; page++) {
    const releases = await fetchReleasesPage(repo, page);
    const latest = pickLatest(releases, identifier, channel);
    if (latest) return latest;
    if (releases.length < PAGE_SIZE) break;
  }
  return null;
}

/** A release's update manifest. Throws if it can't be read or isn't one. */
export async function loadManifest(url: string): Promise<StaticManifest> {
  // A release asset's URL redirects to GitHub's download host, which fetch follows.
  const response = await fetch(url, {
    next: { revalidate: REVALIDATE_SECONDS, tags: [TAURI_RELEASES_CACHE_TAG] },
  });
  if (!response.ok) {
    throw new Error(`GitHub answered ${response.status} for ${url}`);
  }
  return manifestSchema.parse(await response.json());
}

async function fetchReleasesPage(
  repo: string,
  page: number,
): Promise<GithubRelease[]> {
  const url = `https://api.github.com/repos/${repo}/releases?per_page=${PAGE_SIZE}&page=${page}`;
  // Optional: the repos are public, but unauthenticated requests share a small per-IP rate limit.
  const token = process.env.GITHUB_TOKEN;
  const response = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    next: { revalidate: REVALIDATE_SECONDS, tags: [TAURI_RELEASES_CACHE_TAG] },
  });
  if (!response.ok) {
    throw new Error(`GitHub answered ${response.status} for ${url}`);
  }
  return githubReleasesSchema.parse(await response.json());
}
