import { revalidateTag } from 'next/cache';

import { createHash, timingSafeEqual } from 'node:crypto';

import { RELEASES_CACHE_TAG } from '../../../../modules/downloads/load';

/**
 * Expires the downloads page's cached GitHub releases, so the next visit lists a release that was
 * just published instead of waiting out the cache. clipper-desktop's postrelease target calls it
 * with `Authorization: Bearer <RELEASES_REVALIDATE_TOKEN>`.
 */
export function POST(request: Request) {
  const token = process.env.RELEASES_REVALIDATE_TOKEN;
  if (!token) {
    return Response.json(
      { error: 'RELEASES_REVALIDATE_TOKEN is not set' },
      { status: 503 },
    );
  }

  const given = request.headers
    .get('authorization')
    ?.match(/^Bearer (.+)$/)?.[1];
  if (!given || !sameToken(given, token)) {
    return Response.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Expired outright rather than marked stale, so the next visit waits for GitHub instead of
  // getting the old list once more.
  revalidateTag(RELEASES_CACHE_TAG, { expire: 0 });
  return new Response(null, { status: 204 });
}

/** Compares hashes, which are the same length, so timingSafeEqual can't throw on a length mismatch. */
function sameToken(given: string, expected: string): boolean {
  const hash = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(given), hash(expected));
}
