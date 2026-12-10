import { revalidateTag } from 'next/cache';
import { type NextRequest, NextResponse } from 'next/server';

import { isAuthorized } from '../../../../modules/api-token';
import { TAURI_RELEASES_CACHE_TAG } from '../../../../modules/tauri-updates/load';

/**
 * Expires the cached GitHub releases behind /api/tauri/<identifier>/update, so apps see a release
 * that was just published instead of waiting out the cache. The release workflow calls it after
 * releasing any Tauri app, with `Authorization: Bearer <API_TOKEN>`.
 */
export function POST(request: NextRequest) {
  if (!isAuthorized(request.headers.get('authorization'))) {
    return NextResponse.json({ message: 'Unauthorized' }, { status: 401 });
  }

  // Expired outright rather than marked stale, so the next check waits for GitHub instead of
  // getting the old releases once more.
  revalidateTag(TAURI_RELEASES_CACHE_TAG, { expire: 0 });
  return new Response(null, { status: 204 });
}
