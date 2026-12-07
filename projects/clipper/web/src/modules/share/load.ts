import 'server-only';

import { convexAuthNextjsToken } from '@convex-dev/auth/nextjs/server';
import { fetchQuery, preloadQuery } from 'convex/nextjs';
import { headers } from 'next/headers';
import { cache } from 'react';

import { api } from '@platform/convex-contracts';

import { currentSigningWindow, secondsLeftInWindow } from '../signing/window';

/**
 * A cut's share page as whoever's asking sees it (null if they can't), preloaded so the page stays
 * live. Cached for the request, so the page and its metadata read it once.
 */
export const loadShare = cache(async (cutId: string) => {
  const token = await convexAuthNextjsToken();
  return await preloadQuery(
    api.clipper.share.get,
    { cutId, signingWindow: currentSigningWindow(Date.now()) },
    { token },
  );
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
 * A redirect to a public cut's video, embed or thumbnail, freshly signed. Link previews fetch the stable
 * URL and follow it, so a preview keeps working long after any one signed URL expires. Cached
 * until the signing window ends, when a URL signed in it still has a whole window left. A cut
 * that isn't public is a 404, never cached, so making it public takes effect at once.
 */
export async function mediaRedirect(
  cutId: string,
  file: 'video' | 'embed' | 'thumbnail',
): Promise<Response> {
  const now = Date.now();
  const url = await fetchQuery(api.clipper.share.media, {
    cutId,
    file,
    signingWindow: currentSigningWindow(now),
  });
  if (!url) {
    return new Response('Not found', {
      status: 404,
      headers: { 'Cache-Control': 'no-store' },
    });
  }
  const maxAge = secondsLeftInWindow(now);
  return new Response(null, {
    status: 302,
    headers: {
      Location: url,
      'Cache-Control': `public, max-age=${maxAge}, s-maxage=${maxAge}`,
    },
  });
}
