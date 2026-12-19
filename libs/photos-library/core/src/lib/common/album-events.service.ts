import { Injectable } from '@nestjs/common';

import { LiveEventsService } from '@libs/live-events-nest';
import { PHOTOS_LIBRARY_LIVE_TOPICS } from '@libs/photos-library-contracts';

/**
 * Tells the web app what changed (`PHOTOS_LIBRARY_LIVE_TOPICS`), so it refetches it. Call these after the
 * change is committed.
 */
@Injectable()
export class AlbumEvents {
  constructor(private readonly live: LiveEventsService) {}

  /** An album was made or edited, or its listing changed in a way the album list shows. */
  albumsChanged(albumId: string): void {
    this.live.publish(
      { topic: PHOTOS_LIBRARY_LIVE_TOPICS.albums },
      { albumId },
    );
  }

  /** An album's items changed. */
  albumChanged(albumId: string): void {
    this.live.publish(
      { topic: PHOTOS_LIBRARY_LIVE_TOPICS.album, id: albumId },
      {},
    );
  }

  /**
   * A user's uploads moved on, or what they uploaded changed: processed, deleted, or put in or taken
   * out of an album.
   */
  uploadsChanged(uploaderId: string | null, uploadIds: string[] = []): void {
    if (!uploaderId) return;
    this.live.publish(
      { topic: PHOTOS_LIBRARY_LIVE_TOPICS.uploads, id: uploaderId },
      { uploadIds },
    );
  }
}
