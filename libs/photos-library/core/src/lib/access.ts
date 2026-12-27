import { Inject } from '@nestjs/common';
import type { SQL } from 'drizzle-orm';

import type { Tx } from './store/db';

/**
 * Which albums a signed-in user can see, as the app decides: the library asks, on every read and
 * edit made for a user (admin routes, and jobs, see everything). Seeing an album means its items,
 * uploading into it, editing it, and deleting, moving or taking out the items they uploaded.
 */
export type AlbumAccess = {
  /**
   * A condition on the library's `albums` table that holds for the albums `userId` can see, or
   * undefined for every album.
   */
  visibleTo(userId: string): SQL | undefined;
  /**
   * A condition on the library's `albums` table that holds for the albums `userId` owns, where they
   * can take out anyone's items (but not delete them), and delete the album itself. Without it nobody
   * owns any: people only take out their own, and no album can be deleted.
   */
  ownedBy?(userId: string): SQL;
  /**
   * Runs in the transaction that makes an album, so its maker can see it as soon as it exists (an
   * owner row, say).
   */
  created?(tx: Tx, albumId: string, userId: string): Promise<void>;
};

/** Everyone the app lets in sees every album. */
export const EVERY_ALBUM: AlbumAccess = { visibleTo: () => undefined };

export const PHOTOS_LIBRARY_ACCESS = Symbol('PHOTOS_LIBRARY_ACCESS');

/** Injects the library's `AlbumAccess`. */
export const InjectAlbumAccess = () => Inject(PHOTOS_LIBRARY_ACCESS);
