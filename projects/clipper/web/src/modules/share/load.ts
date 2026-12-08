import 'server-only';

import { headers } from 'next/headers';
import { cache } from 'react';

import type { CutFile, Share } from '@projects/clipper-contracts';

import {
  clipperServiceClient,
  failure,
  type Result,
  withClipperService,
} from '../clipper-service/client';

/**
 * A cut's share page as whoever's asking sees it: null if they can't (it's private and not theirs,
 * or doesn't exist, which look the same). Throws if clipper-service can't be asked, so the page
 * errors rather than claiming the cut is private. Cached for the request, so the page and its
 * metadata read it once.
 */
export const loadShare = cache(async (cutId: string): Promise<Share | null> => {
  const result = await withClipperService(
    'viewer',
    async (client): Promise<Result<{ share: Share | null }>> => {
      const response = await client.cuts.get({ params: { cutId } });
      if (response.status === 200) return { ok: true, share: response.body };
      if (response.status === 404) return { ok: true, share: null };
      return failure(response);
    },
  );
  if (!result.ok) throw new Error(result.message);
  return result.share;
});

/** This request's origin, for the absolute URLs link previews need. */
export async function requestOrigin(): Promise<string> {
  const list = await headers();
  const host = list.get('x-forwarded-host') ?? list.get('host') ?? 'localhost';
  const proto =
    list.get('x-forwarded-proto') ??
    (host.startsWith('localhost') ? 'http' : 'https');
  return `${proto}://${host}`;
}

/**
 * Where the media embed service is (`MEDIA_BASE_URL`), which link previews play videos from; null
 * when it isn't set, and they play the page's `embed.mp4` instead.
 */
export function mediaBaseUrl(): string | null {
  return process.env.MEDIA_BASE_URL || null;
}

/**
 * A redirect to a public cut's video, embed or thumbnail, freshly signed. Link previews fetch the
 * stable URL and follow it, so a preview keeps working long after any one signed URL expires.
 * Cached until the signing window ends, when a URL signed in it still has a whole window left. A
 * cut that isn't public is a 404, never cached, so making it public takes effect at once.
 */
export async function mediaRedirect(
  cutId: string,
  file: CutFile,
): Promise<Response> {
  // Anonymous: these links are for anyone, and cached publicly.
  const response = await clipperServiceClient(null).cuts.media({
    params: { cutId, file },
  });
  if (response.status !== 200) {
    return new Response('Not found', {
      status: response.status === 404 ? 404 : 502,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
  const { url, maxAgeSec } = response.body;
  return new Response(null, {
    status: 302,
    headers: {
      Location: url,
      'Cache-Control': `public, max-age=${maxAgeSec}, s-maxage=${maxAgeSec}`,
    },
  });
}
