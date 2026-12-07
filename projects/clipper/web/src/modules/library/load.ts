import 'server-only';

import {
  CLIP_CATEGORIES,
  type ClipCategory,
  type LibraryFilters,
  type LibraryPage,
} from '@projects/clipper-contracts';

import {
  failure,
  type Result,
  withClipperService,
} from '../clipper-service/client';

import type { LibraryView } from './pages';

/** Whether `?category=` names a category; the service refuses any other. */
export function isCategory(value: string): value is ClipCategory {
  return CLIP_CATEGORIES.some((category) => category === value);
}

/** A page of the signed-in user's library, as `view` picks it. */
export function loadLibrary(
  view: LibraryView & { category?: ClipCategory },
): Promise<Result<{ library: LibraryPage }>> {
  return withClipperService('user', async (client) => {
    const response = await client.library.page({
      query: {
        page: view.page,
        order: view.order,
        game: view.game,
        category: view.category,
      },
    });
    return response.status === 200
      ? { ok: true, library: response.body }
      : failure(response);
  });
}

/** The games and categories the library can be narrowed to, counted within the other filter. */
export function loadFilters(
  view: LibraryView & { category?: ClipCategory },
): Promise<Result<{ filters: LibraryFilters }>> {
  return withClipperService('user', async (client) => {
    const response = await client.library.filters({
      query: { game: view.game, category: view.category },
    });
    return response.status === 200
      ? { ok: true, filters: response.body }
      : failure(response);
  });
}
