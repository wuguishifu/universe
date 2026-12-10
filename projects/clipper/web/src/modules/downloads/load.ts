import 'server-only';

import { z } from 'zod';

import {
  type ClipperRelease,
  type GithubRelease,
  isListedClipperRelease,
  RELEASES_REPO,
  toClipperReleases,
} from './releases';

/** The fields of GitHub's release objects that are read. */
const githubReleasesSchema = z.array(
  z.object({
    tag_name: z.string(),
    html_url: z.string(),
    published_at: z.string().nullable(),
    draft: z.boolean(),
    prerelease: z.boolean(),
    assets: z.array(
      z.object({
        name: z.string(),
        size: z.number(),
        browser_download_url: z.string(),
      }),
    ),
  }),
) satisfies z.ZodType<GithubRelease[]>;

/** How many of clipper-desktop's releases the downloads page lists. */
const RELEASE_COUNT = 10;

/** GitHub's largest page. */
const PAGE_SIZE = 100;

/**
 * Every app in the repo releases there, so clipper-desktop's releases are spread thin through the
 * list, and its stable ones thinner still. This bounds how far back it's searched, so the oldest
 * stable releases can drop off the list.
 */
const MAX_PAGES = 10;

/**
 * GitHub is asked again at most this often (seconds), which keeps well inside its rate limit. A new
 * release shows up sooner: clipper-desktop's release expires {@link RELEASES_CACHE_TAG} through
 * /api/releases/revalidate.
 */
const REVALIDATE_SECONDS = 600;

/** The cache tag on every GitHub releases response. */
export const RELEASES_CACHE_TAG = 'clipper-desktop-releases';

/**
 * clipper-desktop's latest releases, newest version first, with its prereleases only when asked
 * for. GitHub lists releases newest first, so this reads pages until it has enough of them. Throws
 * if GitHub can't be read.
 */
export async function loadClipperReleases(
  includePrereleases: boolean,
): Promise<ClipperRelease[]> {
  const found: GithubRelease[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const releases = await fetchReleasesPage(page);
    // Counts only releases the page lists, so drafts and hidden prereleases don't end the search early.
    found.push(
      ...releases.filter((release) =>
        isListedClipperRelease(release, includePrereleases),
      ),
    );
    if (found.length >= RELEASE_COUNT || releases.length < PAGE_SIZE) break;
  }
  return toClipperReleases(found, includePrereleases).slice(0, RELEASE_COUNT);
}

async function fetchReleasesPage(page: number): Promise<GithubRelease[]> {
  const url = `https://api.github.com/repos/${RELEASES_REPO}/releases?per_page=${PAGE_SIZE}&page=${page}`;
  // Optional: the repo is public, but unauthenticated requests share a small per-IP rate limit.
  const token = process.env.GITHUB_TOKEN;
  const response = await fetch(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    next: { revalidate: REVALIDATE_SECONDS, tags: [RELEASES_CACHE_TAG] },
  });
  if (!response.ok) {
    throw new Error(
      `GitHub releases: ${response.status} ${response.statusText}`,
    );
  }
  return githubReleasesSchema.parse(await response.json());
}
